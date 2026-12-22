import { connectInstructions } from "../domain/n8n-connect-instructions.js";
import { flashCopied, publishConnectFacts } from "./session.js";
import { bindFigureDisclosures } from "./figures.js";

const WORKFLOWS = Object.freeze({
  chatgpt: "chatgpt-plan.json", supergrok: "supergrok.json", claude: "claude.json", "local-model": "local-model.json",
});
// What running the copied workflow does, named per route so no route claims another's provider.
const RUN_EFFECT = Object.freeze({
  chatgpt: "Running it sends the prompt through your sidecar to OpenAI and uses your ChatGPT plan. Your plan limits and any credits you allowed apply.",
  supergrok: "Running it sends the prompt through your companion to xAI and uses your SuperGrok plan.",
  claude: "Running it sends the prompt through your companion to Anthropic and uses your Claude plan.",
  "local-model": "Running it sends the prompt to the model on your own server. No provider receives it.",
});

// Which recipe a note is about. Every other note is about the setup as a whole.
const noteRecipe = (code) => code.startsWith("custom_endpoint_") ? "custom-endpoint"
  : code === "n8n_agent_reroute" ? "openai-credential" : null;

// Keys stay in the page's one value element. Alternative recipes refer to it;
// neither a second form nor a workflow ever receives a copy of the secret.
export function renderN8nRecipe(root, instructions, { key, model, url, keyButton, modelPicker, copyIds = {}, companion, announce } = {}) {
  if (instructions.primary.id === "custom-endpoint" && instructions.primary.evidence !== "tested") throw new TypeError("An untested recipe cannot be the main setup.");
  const doc = root.ownerDocument;
  const savedKey = companion === "claude" && !key?.textContent;
  if (keyButton) keyButton.hidden = savedKey;
  const focused = doc.activeElement === modelPicker ? modelPicker : doc.activeElement === keyButton ? keyButton : null;
  const make = (tag, text, className) => {
    const node = doc.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  };
  const copy = (button, value, label, recovery = `Select the ${label} manually.`) => {
    button.type = "button";
    button.onclick = async () => {
      try {
        const text = await value();
        if (!text) throw new Error("No value to copy.");
        await navigator.clipboard.writeText(text);
        flashCopied(button);
        announce?.(`${label} copied.`);
      } catch {
        button.removeAttribute("data-copied");
        announce?.(`Copy failed. ${recovery}`);
      }
    };
    return button;
  };
  const copyButton = (value, label, existing) => {
    const button = existing ?? make("button", undefined, "rm-icon-button rm-icon-button--sm");
    button.setAttribute("aria-label", `Copy ${label}`);
    if (!existing) {
      const icon = make("span", undefined, "rm-icon rm-icon--copy rm-icon--sm");
      icon.setAttribute("aria-hidden", "true");
      button.append(icon);
    }
    return copy(button, value, label);
  };
  const recipe = (data, primary) => {
    const columns = make("div", undefined, "n8n-recipe__columns");
    for (const [heading, fields] of [
      [`Credentials > New > ${data.credential.n8nName}`, data.credential.fields],
      [data.node.n8nName, data.node.settings],
    ]) {
      const section = make("section");
      section.append(make("h4", heading, "rm-field__label"));
      const list = make("dl", undefined, "rm-dl n8n-recipe__fields");
      for (const field of fields) {
        const row = make("div");
        row.dataset.n8nField = field.id;
        row.append(make("dt", field.label));
        const value = make("dd", undefined, "n8n-recipe__value");
        const ref = field.value?.ref;
        let source;
        if (ref === "key") {
          source = primary && key ? key : make("span", "Relmio key shown above");
        } else if (ref === "model") {
          source = primary && model ? model : make("span", model?.textContent || "Choose a model in n8n");
        } else {
          source = primary && field.id === "url" && url ? url
            : primary && field.id === "apiKey" && key ? key : make("span", field.value || field.note);
          if (source === url || source === key) source.textContent = field.value;
        }
        value.append(source);
        if (savedKey && ref === "key") {
          if (!primary) source.textContent = "Use your saved Relmio key.";
          else value.append(make("span", "Use your saved Relmio key."));
        }
        if (primary && ref === "model" && modelPicker) {
          source.hidden = true;
          value.append(modelPicker);
        }
        const canCopy = ref === "model" ? Boolean(model?.textContent)
          : field.copy || ["maxRetries", "timeout", "batchSize"].includes(field.id);
        if (canCopy && (ref !== "key" || primary)) {
          const button = copyButton(
            () => ref === "key" ? key?.textContent : ref === "model" ? model?.textContent : source.textContent,
            ref === "key" ? "Relmio key" : field.label,
            primary && field.id === "apiKey" ? keyButton : undefined,
          );
          if (primary && copyIds[field.id]) button.id = copyIds[field.id];
          value.append(button);
        }
        if (field.note && field.value && !(primary && ref === "key")) value.append(make("span", field.note, "rm-small rm-muted"));
        row.append(value);
        list.append(row);
      }
      section.append(list);
      if (fields === data.node.settings && data.node.parents.length > 1) section.append(make("p", `Use with ${data.node.parents.join(" or ")}.`, "rm-small rm-muted"));
      columns.append(section);
    }
    return columns;
  };
  root.classList.add("n8n-recipe");
  const heading = make("div", undefined, "n8n-recipe__heading");
  heading.append(make("h3", "In n8n", "rm-h3"));
  root.replaceChildren(heading, recipe(instructions.primary, true));
  const keyNote = instructions.primary.credential.fields.find(field => field.value?.ref === "key")?.note;
  if (keyNote) root.append(make("p", keyNote, "rm-small rm-muted n8n-recipe__key-note"));
  const mainNotes = instructions.notes.filter(({ code }) => [null, instructions.primary.id].includes(noteRecipe(code)));
  const untestedVersion = mainNotes.find(({ code }) => code === "n8n_version_untested");
  const reroute = untestedVersion && mainNotes.find(({ code }) => code === "n8n_agent_reroute");
  for (const note of mainNotes) {
    if (note === reroute) continue;
    if (reroute && note === untestedVersion) {
      const details = make("details", undefined, "rm-disclosure rm-disclosure--compact");
      const body = make("div", undefined, "rm-disclosure__body");
      body.append(make("p", reroute.text, "rm-small"));
      details.append(make("summary", note.text), body);
      root.append(details);
    } else root.append(make("p", note.text, "rm-small n8n-recipe__note"));
  }
  if (instructions.alternative) {
    const alternative = make("details", undefined, "rm-disclosure rm-disclosure--compact");
    const untested = instructions.notes.find(({ code }) => code === "custom_endpoint_untested");
    alternative.append(make("summary", untested?.text ?? instructions.alternative.node.n8nName));
    const body = make("div", undefined, "rm-disclosure__body");
    for (const note of instructions.notes.filter((note) => noteRecipe(note.code) === instructions.alternative.id && note !== untested)) {
      body.append(make("p", note.text, "rm-small"));
    }
    body.append(recipe(instructions.alternative, false));
    alternative.append(body);
    root.append(alternative);
  }
  if (instructions.primary.credential.fields.some(field => field.value?.ref === "key")) {
    const details = make("details", undefined, "rm-disclosure rm-disclosure--compact");
    const body = make("div", undefined, "rm-disclosure__body");
    const figure = make("figure", undefined, "rm-figure");
    const art = make("div", undefined, "rm-figure__art");
    art.setAttribute("role", "img");
    art.setAttribute("aria-label", "The Relmio key appears once. Copy it, then paste it into n8n's API Key field.");
    art.dataset.figure = "key-once";
    figure.append(art);
    body.append(figure);
    details.append(make("summary", "Shown once"), body);
    heading.append(details);
    bindFigureDisclosures(root);
  }
  const actions = make("div", undefined, "rm-cluster");
  const workflow = make("button", "Copy test workflow", "rm-button rm-button--sm");
  workflow.dataset.n8nWorkflow = companion;
  const file = WORKFLOWS[companion];
  if (typeof file !== "string") throw new TypeError("No workflow for this companion.");
  const path = `/examples/n8n/${file}`;
  copy(workflow, async () => {
    const response = await fetch(path, { credentials: "omit", mode: "same-origin", redirect: "error" });
    if (!response.ok) throw new Error("The bundled workflow is unavailable.");
    return response.text();
  }, "Test workflow", "Open Workflow steps to download the JSON.");
  const download = make("a", "Download test workflow (JSON, under 2 KB)", "rm-link rm-link--standalone");
  download.href = path;
  download.download = file;
  const guide = make("a", "Configure n8n", "rm-link rm-link--standalone");
  guide.href = "https://relmio.jpfusin.tech/docs/n8n-configuration";
  guide.target = "_blank";
  guide.rel = "noopener noreferrer";
  guide.append(make("span", " (opens in a new tab)", "rm-visually-hidden"));
  const steps = make("details", undefined, "rm-disclosure rm-disclosure--compact");
  const stepsBody = make("div", undefined, "rm-disclosure__body");
  stepsBody.append(make("p", "Paste onto the n8n canvas or import the file. Check your Relmio credential and model, then run it once.", "rm-small"), download, guide);
  steps.append(make("summary", "Workflow steps"), stepsBody);
  actions.append(workflow, steps);
  const footer = make("div", undefined, "n8n-recipe__footer");
  footer.append(actions, make("p", `Copying does not run a request. ${RUN_EFFECT[companion] ?? ""}`.trim(), "rm-small rm-muted"));
  root.append(footer);
  focused?.focus({ preventScroll: true });
}

// Keep the exact version private to the recipe. The guide gets only the version line.
export function renderConnectRecipe(root, options) {
  const version = options.version ?? undefined;
  const line = version ? undefined : root.ownerDocument.body.dataset.guideN8nLine;
  const instructions = connectInstructions({ companion: options.companion, line, version });
  renderN8nRecipe(root, instructions, options);
  publishConnectFacts({ recipe: instructions.primary.id });
}
