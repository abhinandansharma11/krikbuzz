if (
  location.pathname === "/" &&
  ["", "#home"].includes(location.hash) &&
  !matchMedia("(prefers-reduced-motion: reduce)").matches
) {
  const root = document.documentElement,
    stage = document.createElement("div");
  stage.id = "opening";
  stage.setAttribute("aria-hidden", "true");
  stage.innerHTML =
    '<div class="opening-light"></div><div class="brand opening-logo"><img src="/mark.svg" alt="" width="48" height="48">Krikbuzz<span>LIVE</span></div>';
  root.classList.add("opening");
  document.body.prepend(stage);
  const timer = setTimeout(finish, 2450);
  function finish() {
    if (!stage.isConnected) return;
    clearTimeout(timer);
    stage.remove();
    root.classList.remove("opening");
    window.dispatchEvent(new Event("introend"));
    removeEventListener("keydown", key);
    removeEventListener("hashchange", finish);
  }
  function key(e) {
    if (["Escape", "Tab"].includes(e.key)) finish();
  }
  addEventListener("keydown", key);
  addEventListener("hashchange", finish);
  stage.addEventListener("animationend", (event) => {
    if (event.target === stage && event.animationName === "opening-out") finish();
  });
}
