(function () {
  var key = "dbe2.theme";
  var stored = null;
  try {
    var value = localStorage.getItem(key);
    if (value === "light" || value === "dark") stored = value;
  } catch {
    stored = null;
  }
  var system = "light";
  try {
    if (
      window.matchMedia &&
      window.matchMedia("(prefers-color-scheme: dark)").matches
    ) {
      system = "dark";
    }
  } catch {
    system = "light";
  }
  var theme = stored || system;
  document.documentElement.dataset.theme = theme;
  var meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute("content", theme === "dark" ? "#09090b" : "#fafafa");
  }
})();
