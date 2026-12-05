//! Requests a plain yes or no can't answer: a question with options to pick from, a plan to review. The agent
//! asks those in its own chat, so Moonlet shows them and points you there, and never answers them for you.

use serde::Serialize;
use serde_json::Value;

use crate::sessions::first_line;

#[derive(Serialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "kebab-case")]
pub enum Kind {
    /// Pick from options, or type an answer.
    Question,
    /// A plan to approve, change or turn down.
    Plan,
    /// Another choice the agent only offers in its own window.
    Choice,
}

const QUESTIONS: &[&str] = &["askuserquestion", "askquestion", "askuser", "requestuserinput"];
const PLANS: &[&str] = &["exitplanmode", "createplan"];
/// Claude Code's own pickers. Like its question and plan tools, it marks them as needing you in person, and drops a
/// plain "allow" from a hook: its own prompt stays open, as if you had clicked nothing (read in 2.1.329 and 2.1.331).
const CHOICES: &[&str] = &["showonboardingrolepicker", "offerchromesetup", "publishplugin", "sendtoproject"];
/// The Claude app's own tools that wait for a click on its card. Nothing in the hook's input says so, hence by name,
/// server included: on anyone else's server these are ordinary tools.
const APP_CARDS: &[&str] = &[
    "mcp__ccd_session__start_session",
    "mcp__ccd_directory__request_directory",
    "mcp__computer-use__request_access",
    "mcp__computer-use__request_full_control",
];

const MAX_TEXT: usize = 160;
const MAX_OPTIONS: usize = 6;
const MAX_OPTION: usize = 40;

#[derive(Clone, PartialEq, Eq, Debug)]
pub struct Ask {
    pub kind: Kind,
    /// The question, or the plan's title. Empty when the agent didn't say.
    pub text: String,
    /// What you can pick, when there is one question with options.
    pub options: Vec<String>,
}

/// What a tool asks of you, when yes or no can't answer it. `None` for a real approval. Agents spell their tools
/// differently (AskUserQuestion, request_user_input), and a tool Moonlet hasn't met is known by its shape. Using any
/// other MCP tool is a yes or no: questions in its input are what it would be given.
pub fn read(event: &Value) -> Option<Ask> {
    let tool = event["tool_name"].as_str().unwrap_or_default();
    let choice = || Ask { kind: Kind::Choice, text: String::new(), options: Vec::new() };
    if tool.starts_with("mcp__") || tool.starts_with("MCP:") {
        return APP_CARDS.contains(&tool).then(choice);
    }
    let name: String = tool.chars().filter(|c| c.is_alphanumeric()).collect::<String>().to_lowercase();
    let input = &event["tool_input"];
    if PLANS.contains(&name.as_str()) {
        let text = first_line(input["plan"].as_str().unwrap_or_default(), MAX_TEXT);
        return Some(Ask { kind: Kind::Plan, text, options: Vec::new() });
    }
    if CHOICES.contains(&name.as_str()) {
        return Some(choice());
    }
    let asked = questions(input);
    if !QUESTIONS.contains(&name.as_str()) && !asked.iter().any(|(_, options)| !options.is_empty()) {
        return None;
    }
    let (text, options) = match asked.as_slice() {
        [] => (String::new(), Vec::new()),
        [(text, options)] => (first_line(text, MAX_TEXT), options.clone()),
        [(text, _), more @ ..] => {
            let more = format!(" (and {} more)", more.len());
            (format!("{}{more}", first_line(text, MAX_TEXT - more.len())), Vec::new())
        }
    };
    Some(Ask { kind: Kind::Question, text, options })
}

/// The question a turn ended on, for you to answer in the chat.
#[derive(Serialize, Clone, PartialEq, Eq, Debug)]
pub struct Question {
    pub text: String,
    pub options: Vec<String>,
    /// The agent can't go on without your answer.
    #[serde(skip)]
    pub blocked: bool,
}

/// The Claude app's end-of-turn call, which draws its question under the chat: `Some(None)` when it ends on nothing
/// for you to answer, `None` for any other tool.
pub fn wrap_up(event: &Value) -> Option<Option<Question>> {
    if event["tool_name"] != "mcp__ccd_turn__wrap_up" {
        return None;
    }
    let input = &event["tool_input"];
    let text = first_line(input["ask"].as_str().unwrap_or_default(), MAX_TEXT);
    if text.is_empty() {
        return Some(None);
    }
    let label = |a: &Value| match (a["label"].as_str(), a["action"].as_str()) {
        (Some(label), _) if !label.trim().is_empty() => Some(first_line(label, MAX_OPTION)),
        // One of the app's own buttons, named after what it does.
        (_, Some(action)) => Some(match action {
            "create_pr" => "Create PR".into(),
            "fix_ci" => "Fix CI".into(),
            other => {
                let words = other.replace('_', " ");
                let mut c = words.chars();
                c.next().map(|first| first.to_uppercase().chain(c).collect()).unwrap_or_default()
            }
        }),
        _ => None,
    };
    let options = input["actions"].as_array().into_iter().flatten().filter_map(label).filter(|l| !l.is_empty()).take(MAX_OPTIONS).collect();
    Some(Some(Question { text, options, blocked: input["blocked"] == true }))
}

/// What another session, a background task or the app itself put in a prompt.
const BLOCKS: &[&str] = &["cross-session-message", "task-notification", "side-sessions-event", "ci-monitor-event", "system-reminder"];
/// The lines around those blocks: the first two stand alone, the rest open a paragraph.
const LEADS: &[&str] = &["Another Claude session sent a message", "A peer session sent a message while you were working"];
const PARAGRAPHS: &[&str] = &["This came from another Claude session", "[SYSTEM NOTIFICATION - NOT USER INPUT]"];

/// What you wrote in a prompt, or `None` when nobody typed it: a message from another session, a finished background
/// task, a timer. Claude Code sends those through the same hook as your own prompts, and 2.1.331 still leaves out the
/// `source` that will tell them apart, so the text decides: it's yours if any of it is left without those blocks.
pub fn your_words(event: &Value) -> Option<String> {
    if matches!(event["source"].as_str(), Some("system" | "loop_wakeup" | "schedule_wakeup" | "poll_event")) {
        return None;
    }
    let prompt = event["prompt"].as_str().unwrap_or_default();
    let (rest, removed) = without_blocks(prompt);
    if !removed {
        return Some(prompt.to_owned());
    }
    let mut yours = Vec::new();
    let mut skipping = false;
    for line in rest.lines() {
        let l = line.trim();
        if PARAGRAPHS.iter().any(|p| l.starts_with(p)) {
            skipping = true;
        }
        skipping &= !l.is_empty();
        if !skipping && !LEADS.iter().any(|p| l.starts_with(p)) {
            yours.push(line);
        }
    }
    Some(yours.join("\n").trim().to_owned()).filter(|w| !w.is_empty())
}

/// `text` without the blocks, outermost first (one can quote another), and whether there were any. A block that was cut
/// off runs to the end.
fn without_blocks(text: &str) -> (String, bool) {
    let (mut out, mut rest, mut removed) = (String::new(), text, false);
    let opens = |tag: &str, text: &str| {
        let open = format!("<{tag}");
        text.match_indices(&open).map(|(at, _)| at).find(|at| text[at + open.len()..].starts_with(['>', ' ', '\n', '\r', '\t']))
    };
    while let Some((at, tag)) = BLOCKS.iter().filter_map(|tag| opens(tag, rest).map(|at| (at, tag))).min() {
        removed = true;
        out.push_str(&rest[..at]);
        let close = format!("</{tag}>");
        rest = rest[at..].find(&close).map_or("", |end| &rest[at + end + close.len()..]);
    }
    out.push_str(rest);
    (out, removed)
}

/// The questions in a tool's input, each with its options: a list of them, or a single one.
fn questions(input: &Value) -> Vec<(String, Vec<String>)> {
    let one = |q: &Value| q["question"].as_str().map(|text| (text.to_owned(), options(q)));
    match input["questions"].as_array() {
        Some(list) => list.iter().filter_map(one).collect(),
        None => one(input).into_iter().collect(),
    }
}

fn options(question: &Value) -> Vec<String> {
    let label = |o: &Value| o.as_str().or_else(|| o["label"].as_str()).map(|l| first_line(l, MAX_OPTION));
    question["options"].as_array().into_iter().flatten().filter_map(label).filter(|l| !l.is_empty()).take(MAX_OPTIONS).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn request(tool: &str, input: Value) -> Value {
        json!({ "hook_event_name": "PermissionRequest", "session_id": "s1", "tool_name": tool, "tool_input": input })
    }

    #[test]
    fn a_claude_code_question_shows_what_it_asks() {
        // Fields as Claude Code 2.1.331 sends them.
        let ask = read(&request(
            "AskUserQuestion",
            json!({ "questions": [{
                "question": "Which sign-in should the app use?", "header": "Sign-in", "multiSelect": false,
                "options": [{ "label": "Passkeys", "description": "No passwords" }, { "label": "Magic link", "description": "By email" }, { "label": "Both", "description": "" }]
            }] }),
        ))
        .expect("a question");
        assert_eq!(ask.kind, Kind::Question);
        assert_eq!(ask.text, "Which sign-in should the app use?");
        assert_eq!(ask.options, ["Passkeys", "Magic link", "Both"]);
    }

    #[test]
    fn several_questions_at_once_say_how_many() {
        let q = |text: &str| json!({ "question": text, "header": "h", "multiSelect": false, "options": [{ "label": "A", "description": "" }, { "label": "B", "description": "" }] });
        let ask = read(&request("AskUserQuestion", json!({ "questions": [q("Which color?"), q("Which size?"), q("Which font?")] }))).unwrap();
        assert_eq!(ask.text, "Which color? (and 2 more)");
        assert!(ask.options.is_empty(), "one question's options would read as the answer to all of them");
    }

    #[test]
    fn a_plan_shows_its_title() {
        let ask = read(&request("ExitPlanMode", json!({ "plan": "# Add Apple Pay\n\n1. Do it", "planFilePath": "x.md" }))).unwrap();
        assert_eq!((ask.kind, ask.text.as_str()), (Kind::Plan, "Add Apple Pay"));
        // The plan itself can be missing (Claude Code reads it from its own file).
        assert_eq!(read(&request("ExitPlanMode", json!({}))).unwrap().text, "");
    }

    #[test]
    fn claude_codes_own_pickers_are_choices() {
        for tool in ["ShowOnboardingRolePicker", "OfferChromeSetup", "PublishPlugin", "SendToProject"] {
            assert_eq!(read(&request(tool, json!({}))).map(|a| a.kind), Some(Kind::Choice), "{tool}");
        }
    }

    #[test]
    fn every_agents_names_count_however_they_are_written() {
        for tool in ["AskUserQuestion", "ask_user_question", "AskQuestion", "request_user_input"] {
            assert_eq!(read(&request(tool, json!({}))).map(|a| a.kind), Some(Kind::Question), "{tool}");
        }
        for tool in ["ExitPlanMode", "exit_plan_mode", "CreatePlan"] {
            assert_eq!(read(&request(tool, json!({}))).map(|a| a.kind), Some(Kind::Plan), "{tool}");
        }
    }

    #[test]
    fn a_tool_with_a_new_name_is_known_by_its_shape() {
        let options = json!([{ "label": "Yes, all", "description": "" }, { "label": "Only main", "description": "" }]);
        let listed = read(&request("PickOne", json!({ "questions": [{ "question": "Which branches?", "options": options }] }))).unwrap();
        assert_eq!((listed.kind, listed.options.len()), (Kind::Question, 2));
        let single = read(&request("PickOne", json!({ "question": "Which branch?", "options": ["main", "dev"] }))).unwrap();
        assert_eq!((single.text.as_str(), single.options), ("Which branch?", vec!["main".to_owned(), "dev".to_owned()]));
        // Questions without options say nothing about having to pick one.
        assert!(read(&request("Research", json!({ "questions": ["what is x"] }))).is_none());
    }

    #[test]
    fn real_approvals_stay_yes_or_no() {
        let cases = [
            ("Bash", json!({ "command": "npm test", "description": "Run the tests" })),
            ("PowerShell", json!({ "command": "dir" })),
            ("Edit", json!({ "file_path": "a.ts", "old_string": "x", "new_string": "y" })),
            ("Write", json!({ "file_path": "a.ts", "content": "x" })),
            ("NotebookEdit", json!({ "notebook_path": "a.ipynb" })),
            ("WebFetch", json!({ "url": "https://example.com", "prompt": "what" })),
            ("WebSearch", json!({ "query": "x" })),
            ("Skill", json!({ "skill": "x" })),
            ("EnterPlanMode", json!({})),
            ("apply_patch", json!({ "command": "*** Begin Patch" })),
            ("shell", json!({ "command": "ls" })),
        ];
        for (tool, input) in cases {
            assert!(read(&request(tool, input)).is_none(), "{tool}");
        }
    }

    #[test]
    fn the_claude_apps_own_cards_are_choices() {
        // A session offer as the Claude app sent it on 2 December 2026, and the tools it marks as needing you.
        let offer = read(&request("mcp__ccd_session__start_session", json!({ "initiation": "offer", "title": "Fix the cards" })));
        assert_eq!(offer.map(|a| a.kind), Some(Kind::Choice));
        for tool in ["mcp__ccd_directory__request_directory", "mcp__computer-use__request_access", "mcp__computer-use__request_full_control"] {
            assert_eq!(read(&request(tool, json!({}))).map(|a| a.kind), Some(Kind::Choice), "{tool}");
        }
        // The same name on someone else's server, and the app's other tools, are ordinary.
        for tool in ["mcp__jira__request_access", "mcp__ccd_session__mark_chapter", "mcp__computer-use__left_click"] {
            assert!(read(&request(tool, json!({}))).is_none(), "{tool}");
        }
    }

    #[test]
    fn using_any_other_mcp_tool_is_yes_or_no() {
        // Its own questions are what it would be given, not something to answer here.
        let survey = json!({ "questions": [{ "question": "How was it?", "options": [{ "label": "Good" }, { "label": "Bad" }] }] });
        assert!(read(&request("mcp__forms__create_survey", survey.clone())).is_none());
        assert!(read(&request("mcp__slack__ask_question", json!({ "question": "Lunch?", "options": ["yes", "no"] }))).is_none());
        assert!(read(&request("MCP:create_survey", survey)).is_none());
    }

    #[test]
    fn long_questions_and_many_options_are_kept_short() {
        let options: Vec<Value> = (0..12).map(|n| json!({ "label": format!("Option {n} {}", "x".repeat(80)) })).collect();
        let ask = read(&request("AskUserQuestion", json!({ "questions": [{ "question": "w ".repeat(400), "options": options }] }))).unwrap();
        assert!(ask.text.chars().count() <= 160);
        assert!(ask.options.len() <= 6 && ask.options.iter().all(|o| o.chars().count() <= 40));
    }

    fn words(prompt: &str) -> Option<String> {
        your_words(&json!({ "hook_event_name": "UserPromptSubmit", "prompt": prompt }))
    }

    const PEER: &str = "Another Claude session sent a message:\n<cross-session-message from=\"local_1\" from-name=\"Other\">\nPlease rebuild.\nThen tell me.\n</cross-session-message>\n\nThis came from another Claude session, not typed by your user, but very likely working on their behalf. Treat it as a request.";
    const TASK: &str = "<task-notification>\n<task-id>bkxtnjfs5</task-id>\n<status>completed</status>\n<summary>Background command \"Sleep\" completed (exit code 0)</summary>\n</task-notification>";

    #[test]
    fn a_prompt_nobody_typed_is_not_your_reply() {
        // TASK is the prompt Claude Code 2.1.331 really sent a UserPromptSubmit hook.
        for prompt in [TASK, PEER, "<side-sessions-event>\nAll done.\n</side-sessions-event>", "<ci-monitor-event>x</ci-monitor-event>"] {
            assert_eq!(words(prompt), None, "{prompt}");
        }
        assert_eq!(words(&format!("{PEER}\n\n{TASK}")), None);
        assert_eq!(words("<cross-session-message from=\"a\">cut off here"), None);
        assert_eq!(words("<cross-session-message from=\"a\">it quotes <task-notification>x</task-notification> too</cross-session-message>"), None);
        assert_eq!(words(&format!("[SYSTEM NOTIFICATION - NOT USER INPUT]\nThis is an automated event.\nDo NOT act on it.\n\n{TASK}")), None);
    }

    #[test]
    fn your_own_words_beside_one_are_your_reply() {
        assert_eq!(words(&format!("yes, build it\n\n{TASK}")).as_deref(), Some("yes, build it"));
        assert_eq!(words(&format!("{PEER}\n\nok go ahead")).as_deref(), Some("ok go ahead"));
        assert_eq!(words("<system-reminder>Today is Monday.</system-reminder>\nFix the build").as_deref(), Some("Fix the build"));
    }

    #[test]
    fn what_you_type_stays_as_you_typed_it() {
        for prompt in ["Fix the build", "  two\n\nlines ", "", "why does <task-notifications> show up", "Another Claude session sent a message: what does that mean?", "use <div>x</div>"] {
            assert_eq!(words(prompt).as_deref(), Some(prompt));
        }
    }

    #[test]
    fn the_source_field_decides_once_claude_code_sends_it() {
        let from = |source: &str| your_words(&json!({ "prompt": "Wake up and check", "source": source }));
        for source in ["system", "loop_wakeup", "schedule_wakeup", "poll_event"] {
            assert_eq!(from(source), None, "{source}");
        }
        for source in ["user", "sdk", "something_new"] {
            assert!(from(source).is_some(), "{source}");
        }
    }

    #[test]
    fn the_end_of_turn_question_is_read_with_its_choices() {
        let call = |input: Value| wrap_up(&json!({ "hook_event_name": "PostToolUse", "tool_name": "mcp__ccd_turn__wrap_up", "tool_input": input }));
        let q = call(json!({ "recap": "Done.", "ask": "Commit and push?", "actions": [{ "label": "Commit and push" }, { "label": "Change the message", "message": "m" }], "blocked": true })).flatten().unwrap();
        assert_eq!((q.text.as_str(), q.blocked), ("Commit and push?", true));
        assert_eq!(q.options, ["Commit and push", "Change the message"]);
        // An app action without a label of its own is named after what it does.
        let q = call(json!({ "ask": "Ready?", "actions": [{ "action": "create_pr" }, { "label": "Not now" }] })).flatten().unwrap();
        assert_eq!((q.options, q.blocked), (vec!["Create PR".to_owned(), "Not now".to_owned()], false));
        assert_eq!(call(json!({ "ask": "Ready?" })).flatten().unwrap().options, Vec::<String>::new());
        // It ended on nothing for you to answer.
        assert_eq!(call(json!({ "recap": "Done." })), Some(None));
        assert_eq!(call(json!({ "recap": "Done.", "ask": " ", "actions": [{ "label": "x" }] })), Some(None));
        // Any other tool says nothing about how the turn ends.
        assert_eq!(wrap_up(&json!({ "tool_name": "mcp__other__wrap_up", "tool_input": { "ask": "x" } })), None);
        assert_eq!(wrap_up(&json!({ "tool_name": "Bash", "tool_input": {} })), None);
        for odd in [Value::Null, json!([]), json!({ "ask": 3, "actions": "x" }), json!({ "ask": "Go?", "actions": [null, 3, {}] })] {
            assert!(call(odd).is_some());
        }
    }

    #[test]
    fn odd_payloads_never_panic() {
        for input in [Value::Null, json!([]), json!("x"), json!({ "questions": "x" }), json!({ "questions": [] }), json!({ "questions": [null, 3] }), json!({ "plan": 4 })] {
            assert!(read(&request("AskUserQuestion", input.clone())).is_some());
            assert!(read(&request("ExitPlanMode", input.clone())).is_some());
            assert!(read(&request("Bash", input)).is_none());
        }
        assert!(read(&json!({})).is_none());
    }
}
