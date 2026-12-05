/** Icons and the moon's surface, defined once and referenced with <use>. */
export const SPRITE = String.raw`<defs>
    <radialGradient id="m-surf" cx="40%" cy="36%" r="70%"><stop offset="0" stop-color="#F7F5EF"/><stop offset=".55" stop-color="#E3E0D8"/><stop offset=".9" stop-color="#BAB6AD"/><stop offset="1" stop-color="#9F9B92"/></radialGradient>
    <filter id="m-soft" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation=".75"/></filter>
    <filter id="m-blur" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation=".42"/></filter>
    <clipPath id="m-clip"><circle cx="12" cy="12" r="11"/></clipPath>
    <!-- The near side: Procellarum, Imbrium, Serenitatis, Tranquillitatis, Crisium, Fecunditatis, Nubium; Tycho, Copernicus, Kepler. -->
    <filter id="m-grain" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency=".75" numOctaves="3" seed="7"/><feColorMatrix type="saturate" values="0"/><feComposite in2="SourceGraphic" operator="in"/></filter>
    <g id="m-face" clip-path="url(#m-clip)">
      <g filter="url(#m-blur)"><g id="m-maria" fill="#76726A">
        <path d="M3.4 9.6c1.1-1.6 2.9-1.4 3.6.2.6 1.4.2 3.1.6 4.6.5 1.7-.2 3.6-1.8 3.9-1.7.3-3-1.2-3.2-3-.2-1.9-.2-4.2.8-5.7z" fill-opacity=".38"/>
        <path d="M6.2 6.6c1.3-1.4 3.6-1.6 5.1-.7 1.1.7 1 2.2-.1 2.9-1 .7-2.2.6-3.1 1.2-1 .6-2.3.4-2.6-.6-.3-1 .1-2.1.7-2.8z" fill-opacity=".55"/>
        <ellipse cx="13.6" cy="7.9" rx="1.8" ry="1.6" fill-opacity=".55"/>
        <path d="M13.3 10.6c1-.9 2.8-.9 3.8 0 .9.8.7 2.2-.3 2.8-1.1.6-2.7.6-3.5-.2-.7-.7-.6-1.9 0-2.6z" fill-opacity=".5"/>
        <ellipse cx="19" cy="9.4" rx="1.25" ry="1" fill-opacity=".62"/>
        <ellipse cx="17.7" cy="14.3" rx="1.2" ry="1.7" transform="rotate(12 17.7 14.3)" fill-opacity=".4"/>
        <ellipse cx="10.3" cy="16.5" rx="2" ry="1.3" fill-opacity=".34"/>
        <ellipse cx="11.6" cy="11.9" rx=".9" ry=".7" fill-opacity=".3"/>
      </g></g>
      <g fill="#FFFFFF" filter="url(#m-blur)"><circle cx="11.3" cy="19.6" r=".8" fill-opacity=".7"/><circle cx="9.3" cy="11" r=".55" fill-opacity=".55"/><circle cx="6.6" cy="10.6" r=".42" fill-opacity=".45"/><circle cx="4.6" cy="9.4" r=".38" fill-opacity=".5"/></g>
      <g fill="#6E6A62" fill-opacity=".3"><circle cx="14.6" cy="18.2" r=".5"/><circle cx="16.4" cy="5.6" r=".4"/><circle cx="19.6" cy="12.9" r=".35"/><circle cx="7.6" cy="18" r=".4"/><circle cx="12.8" cy="3.6" r=".35"/></g>
      <circle cx="12" cy="12" r="11" fill="#000" filter="url(#m-grain)" opacity=".2" style="mix-blend-mode:multiply"/>
    </g>
    <!-- The same face without filters, for small moons drawn by the hundred. -->
    <g id="m-face-lite" clip-path="url(#m-clip)"><use href="#m-maria"/><circle cx="11.3" cy="19.6" r=".8" fill="#fff" fill-opacity=".6"/></g>
  </defs>
  <symbol id="i-today" viewBox="0 0 16 16"><circle cx="8" cy="8" r="5.6" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M8 4.6V8l2.2 1.4" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></symbol>
  <symbol id="i-agents" viewBox="0 0 16 16"><rect x="2" y="3" width="12" height="10" rx="3" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M5 7l1.6 1.4L5 9.8M8.4 10h2.6" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></symbol>
  <symbol id="i-gear" viewBox="0 0 16 16"><circle cx="8" cy="8" r="2.2" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M8 1.8v1.6M8 12.6v1.6M1.8 8h1.6M12.6 8h1.6M3.6 3.6l1.1 1.1M11.3 11.3l1.1 1.1M3.6 12.4l1.1-1.1M11.3 4.7l1.1-1.1" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></symbol>
  <symbol id="i-moon" viewBox="0 0 16 16"><path d="M11.8 10.6A5.4 5.4 0 0 1 5.4 4.2a5.4 5.4 0 1 0 6.4 6.4z" fill="currentColor"/></symbol>
  <symbol id="i-orbit" viewBox="0 0 16 16"><circle cx="8" cy="8" r="2" fill="currentColor"/><ellipse cx="8" cy="8" rx="6.4" ry="3.2" fill="none" stroke="currentColor" stroke-width="1.2" transform="rotate(-25 8 8)"/></symbol>
  <symbol id="i-bolt" viewBox="0 0 16 16"><path d="M9 1.8 3.6 9h4l-1 5.2L12.4 7h-4z" fill="currentColor"/></symbol>
  <symbol id="i-crown" viewBox="0 0 16 16"><path d="M2.6 12h10.8M3 10.2 2.4 5l3.4 2.4L8 3.4l2.2 4 3.4-2.4-.6 5.2z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></symbol>
  <symbol id="i-shield" viewBox="0 0 16 16"><path d="M8 1.8 13 3.6v4.1c0 3.1-2.1 5.5-5 6.5-2.9-1-5-3.4-5-6.5V3.6z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></symbol>
  <symbol id="i-book" viewBox="0 0 16 16"><path d="M3 3.2h4.2c.9 0 .8.6.8 1.2v8.4c0-.6-.4-1-1.2-1H3zM13 3.2H8.8c-.9 0-.8.6-.8 1.2v8.4c0-.6.4-1 1.2-1H13z" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/></symbol>
  <symbol id="i-play" viewBox="0 0 12 12"><path d="M3.5 2.2v7.6L9.8 6z" fill="currentColor"/></symbol>
  <symbol id="i-x" viewBox="0 0 14 14"><path d="M3.5 3.5l7 7M10.5 3.5l-7 7" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></symbol>
  <symbol id="i-check" viewBox="0 0 16 16"><path d="M3.4 8.4l3 3 6.2-6.6" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></symbol>
  <symbol id="i-sun" viewBox="0 0 16 16"><circle cx="8" cy="8" r="2.8" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M8 1.6v1.6M8 12.8v1.6M1.6 8h1.6M12.8 8h1.6M3.5 3.5l1.1 1.1M11.4 11.4l1.1 1.1M3.5 12.5l1.1-1.1M11.4 4.6l1.1-1.1" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></symbol>
  <symbol id="i-bell" viewBox="0 0 16 16"><path d="M4 11.2V7.4a4 4 0 0 1 8 0v3.8l1.2 1.4H2.8zM6.6 14h2.8" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></symbol>
  <symbol id="i-keys" viewBox="0 0 16 16"><rect x="1.8" y="4" width="12.4" height="8" rx="2" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M4.4 6.6h.01M6.8 6.6h.01M9.2 6.6h.01M11.6 6.6h.01M5 9.4h6" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></symbol>
  <symbol id="i-search" viewBox="0 0 16 16"><circle cx="7.2" cy="7.2" r="4.4" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M10.4 10.4l3.2 3.2" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></symbol>
  <symbol id="i-palette" viewBox="0 0 16 16"><path d="M8 2a6 6 0 0 0 0 12c1 0 1.4-.6 1.2-1.4-.3-1 .3-1.8 1.3-1.8H12a2 2 0 0 0 2-2A6 6 0 0 0 8 2z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/><circle cx="5.2" cy="7.4" r=".9" fill="currentColor"/><circle cx="7.6" cy="5" r=".9" fill="currentColor"/><circle cx="10.6" cy="5.8" r=".9" fill="currentColor"/></symbol>
  `;

