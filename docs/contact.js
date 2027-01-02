/*
 * Contact form in index.html. Sends to the Cloudflare Worker in contact-worker/.
 * The form stays hidden without JavaScript and until data-sitekey is filled in.
 * Turnstile (Cloudflare's bot check) is only loaded once somebody uses the form.
 */
(() => {
  const form = document.getElementById("contact-form");
  const local = ["localhost", "127.0.0.1"].includes(location.hostname);
  // On your own computer: Turnstile's public test key and "wrangler dev".
  const sitekey = local ? "1x00000000000000000000AA" : form.dataset.sitekey;
  const endpoint = local ? "http://localhost:8787" : form.dataset.endpoint;
  if (!sitekey) return;
  document.querySelectorAll("[data-contact]").forEach((element) => (element.hidden = false));

  const status = document.getElementById("contact-status");
  const button = form.querySelector("button");
  const MAIL = "robert@andruschow.de";
  const ERRORS = {
    invalid: "Please check your name, email address and message.",
    verification: "The bot check did not succeed. Please try again.",
    rate_limit: "Too many attempts. Please wait a minute and try again.",
  };
  const FALLBACK = "Sorry, that did not work. Please write to me directly:";

  let widget; // set once Turnstile is shown
  let loading = false;
  let failed = false;
  let token = "";
  let waiting = false; // "Send" was pressed before the bot check was done

  function show(text, { error = false, mail = false } = {}) {
    status.textContent = text;
    status.classList.toggle("contact-error", error);
    if (mail) {
      const link = document.createElement("a");
      link.href = `mailto:${MAIL}`;
      link.textContent = MAIL;
      status.append(" ", link);
    }
  }

  function done() {
    waiting = false;
    button.disabled = false;
  }

  function turnstileFailed() {
    failed = true;
    token = "";
    if (waiting) {
      done();
      show(FALLBACK, { error: true, mail: true });
    }
  }

  function loadTurnstile() {
    if (loading) return;
    loading = true;
    const script = document.createElement("script");
    script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    script.onload = () => {
      widget = turnstile.render("#contact-turnstile", {
        sitekey,
        action: "contact",
        theme: "light",
        size: "flexible",
        appearance: "interaction-only",
        callback: (value) => {
          token = value;
          failed = false;
          if (waiting) send();
        },
        "expired-callback": () => (token = ""),
        "error-callback": turnstileFailed,
      });
    };
    script.onerror = () => {
      script.remove();
      loading = false; // the next attempt loads it again
      turnstileFailed();
    };
    document.head.append(script);
  }

  async function send() {
    waiting = false;
    show("Sending…");
    let error = "unavailable";
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...Object.fromEntries(new FormData(form)), token }),
      });
      error = response.ok ? "" : (await response.json()).error;
    } catch {
      // Offline or blocked, handled like "unavailable".
    }
    // Every token works only once.
    token = "";
    turnstile.reset(widget);
    done();
    if (!error) {
      form.reset();
      show("Thank you! Your message has been sent.");
    } else if (ERRORS[error]) {
      show(ERRORS[error], { error: true });
    } else {
      show(FALLBACK, { error: true, mail: true });
    }
  }

  form.addEventListener("focusin", loadTurnstile, { once: true });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    button.disabled = true;
    if (token) return send();
    waiting = true;
    show("One moment, checking that you are not a bot…");
    loadTurnstile();
    if (failed && widget) turnstile.reset(widget);
  });
})();
