function setStatus(message, isError = false) {
  const statusEl = document.getElementById("status");
  statusEl.textContent = message;
  statusEl.style.color = isError ? "#b4422f" : "#6b6a63";
}

function setAuthStatus(message, isError = true) {
  const el = document.getElementById("authStatus");
  el.textContent = message;
  el.style.color = isError ? "#b4422f" : "#2f7a3d";
}

function setResponse(message) {
  document.getElementById("response").textContent = message || "";
}

function show(el) { el.classList.remove("hidden"); }
function hide(el) { el.classList.add("hidden"); }

function renderSession(user) {
  const badge = document.getElementById("sessionBadge");
  const authCard = document.getElementById("authCard");
  const main = document.getElementById("mainPanel");

  if (user) {
    document.getElementById("sessionWho").textContent =
      user.email || user.phone || user.name || "Signed in";
    document.getElementById("sessionRole").textContent = "";
    show(badge);
    hide(authCard);
    show(main);
  } else {
    hide(badge);
    show(authCard);
    hide(main);
  }
}

async function loadSession() {
  try {
    const result = await chrome.runtime.sendMessage({ type: "SETU_AUTH_GET_SESSION" });
    renderSession(result?.user || null);
  } catch (_err) {
    renderSession(null);
  }
}

async function sendPrompt() {
  const prompt = document.getElementById("prompt").value.trim();
  if (!prompt) {
    setStatus("Enter a prompt first.", true);
    return;
  }

  setStatus("Sending request...");
  setResponse("");

  try {
    const result = await chrome.runtime.sendMessage({
      type: "SETU_CLAUDE_MESSAGE",
      payload: { prompt }
    });

    if (!result?.ok) {
      if (result?.reason === "auth_required") {
        renderSession(null);
        setAuthStatus(result.error || "Please sign in to continue.");
        setStatus("");
        return;
      }
      setStatus(result?.error || "Request failed", true);
      return;
    }

    setStatus("Done.");
    setResponse(result.text || "(No response text returned)");
  } catch (err) {
    setStatus(`Error: ${err.message}`, true);
  }
}

async function handleGoogleSignIn() {
  setAuthStatus("Opening Google sign-in...", false);
  try {
    const result = await chrome.runtime.sendMessage({ type: "SETU_AUTH_GOOGLE_SIGN_IN" });
    if (!result?.ok) {
      setAuthStatus(result?.error || "Google sign-in failed.");
      return;
    }
    setAuthStatus("");
    renderSession(result.user);
  } catch (err) {
    setAuthStatus(err.message || "Google sign-in failed.");
  }
}

async function handleSignOut() {
  try {
    await chrome.runtime.sendMessage({ type: "SETU_AUTH_SIGN_OUT" });
  } catch (_err) {
    // ignore
  }
  renderSession(null);
  setStatus("");
  setResponse("");
}

document.getElementById("sendBtn").addEventListener("click", sendPrompt);
document.getElementById("settingsBtn").addEventListener("click", () => {
  chrome.runtime.openOptionsPage();
});
document.getElementById("googleSignInBtn").addEventListener("click", handleGoogleSignIn);
document.getElementById("signOutBtn").addEventListener("click", handleSignOut);

loadSession();
