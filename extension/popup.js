// The popup is a frame around the Axion app's /popup route. The wallet itself (vault, signing
// worker, agents, swaps) is the web app: the frame keeps the app's origin, so the popup and a
// normal tab share one encrypted vault and the sign-in challenge names the same host.
// This file holds no keys and no wallet logic.

const app = String(self.AXION_APP_URL || "").replace(/\/$/, "");
const frame = document.getElementById("app");
const loading = document.getElementById("loading");
const offline = document.getElementById("offline");

document.getElementById("origin").textContent = app;
document.getElementById("open").href = `${app}/dashboard`;
document.getElementById("retry").addEventListener("click", open);

frame.addEventListener("load", () => {
  loading.hidden = true;
  frame.hidden = false;
});

function open() {
  offline.hidden = true;
  loading.hidden = false;
  frame.hidden = true;
  // host_permissions cover the app origin, so this probe is not blocked by CORS.
  fetch(`${app}/popup`, { method: "HEAD", cache: "no-store" })
    .then((res) => {
      if (!res.ok && res.status >= 500) throw new Error(String(res.status));
      frame.src = `${app}/popup`;
    })
    .catch(() => {
      loading.hidden = true;
      offline.hidden = false;
    });
}

open();
