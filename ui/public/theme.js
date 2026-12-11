// The saved theme, else the OS setting, applied before the page paints.
(function () {
  var saved = null;
  try { saved = localStorage.getItem("wr-theme"); } catch (e) { /* storage blocked */ }
  var dark = saved ? saved === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
  document.documentElement.classList.toggle("dark", dark);
})();
