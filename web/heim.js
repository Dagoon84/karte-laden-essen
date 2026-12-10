/* Gemeinsame Geräte-Erkennung für alle Apps.
   Gleiche Regel wie das Dashboard: schmal (≤640px) oder Handy quer → "handy", sonst "desktop" (iPad = desktop).
   Setzt <html class="handy|desktop"> sofort (Skript im <head> laden, nicht defer) und meldet Wechsel als Ereignis "heim:modus". */
(function () {
  var q = matchMedia("(max-width: 640px), (max-height: 500px) and (pointer: coarse)");
  var h = document.documentElement;
  function setze() {
    var handy = q.matches;
    h.classList.toggle("handy", handy);
    h.classList.toggle("desktop", !handy);
    window.HEIM_MODUS = handy ? "handy" : "desktop";
    try { window.dispatchEvent(new CustomEvent("heim:modus", { detail: window.HEIM_MODUS })); } catch (e) {}
  }
  setze();
  if (q.addEventListener) q.addEventListener("change", setze); else q.addListener(setze);
})();
