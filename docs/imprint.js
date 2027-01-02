/*
 * "Show contact details" in impressum.html. The details are only encoded, not secret:
 * this keeps simple bots from collecting them.
 */
(() => {
  const button = document.getElementById("show");
  const details = document.getElementById("details");
  button.hidden = false;

  button.addEventListener("click", () => {
    const bytes = Uint8Array.from(atob(button.dataset.details), (char) => char.charCodeAt(0));
    const lines = new TextDecoder().decode(bytes).split("\n");
    const mail = document.createElement("a");
    mail.textContent = lines.pop();
    mail.href = `mailto:${mail.textContent}`;
    details.append(lines.join("\n"), "\n\nEmail: ", mail);
    details.hidden = false;
    button.remove();
    details.focus(); // so that screen readers read it out
  });
})();
