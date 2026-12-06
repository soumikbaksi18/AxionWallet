// Runs only on the Axion app's own origin. It answers the app's "is the extension installed?"
// ping with the extension's version, so the install page can show the installed state.
// It reads nothing from the page and touches no wallet data.

(() => {
  const version = chrome.runtime.getManifest().version;
  const reply = () => window.postMessage({ source: "axion-extension", type: "pong", version }, window.location.origin);

  window.addEventListener("message", (event) => {
    if (event.source !== window || event.origin !== window.location.origin) return;
    if (event.data && event.data.source === "axion-app" && event.data.type === "ping") reply();
  });

  reply();
})();
