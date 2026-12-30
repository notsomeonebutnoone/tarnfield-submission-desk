// Decision form: ask for an override reason only when the choice differs from the agent.
document.querySelectorAll("form.decide").forEach((form) => {
  const rec = form.dataset.rec;
  const override = form.querySelector(".override");
  const referTo = form.querySelector(".refer-to");
  const terms = form.querySelector(".terms");
  const sync = () => {
    const v = form.querySelector("input[name=outcome]:checked")?.value;
    const differs = v && v !== rec;
    override.hidden = !differs;
    override.querySelector("textarea").required = differs;
    if (referTo) referTo.hidden = v !== "refer";
    if (terms) terms.hidden = v !== "quote";
  };
  form.addEventListener("change", sync);
  sync();
});
// Keyboard access for clickable queue rows.
document.querySelectorAll("table.queue tbody tr").forEach((tr) =>
  tr.addEventListener("keydown", (e) => e.key === "Enter" && tr.querySelector("a")?.click()),
);
