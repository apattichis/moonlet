import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/mona-sans/standard.css";
import "./hub.css";
import { HubApp } from "./HubApp";
import { isMac } from "../platform";

// A Mac draws its own window buttons over the sidebar (lib.rs show_hub): hub.css makes room for them.
if (isMac) document.documentElement.classList.add("mac");

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <HubApp />
  </StrictMode>,
);
