import { connectInstructions } from "../domain/n8n-connect-instructions.js";
import { flashCopied, publishConnectFacts } from "./session.js";
import { bindFigureDisclosures } from "./figures.js";

const WORKFLOWS = Object.freeze({
  chatgpt: "chatgpt-plan.json", supergrok: "supergrok.json", claude: "claude.json", "local-model": "local-model.json",
});
// What running the copied workflow does, named per route so no route claims another's provider: in
// short beside the button, and in full in Details.
const RUN_COST = Object.freeze({
  chatgpt: "A run uses your ChatGPT plan.", supergrok: "A run uses your SuperGrok plan.",
  claude: "A run uses your Claude plan.", "local-model": "A run stays on your own machine.",
});
const RUN_EFFECT = Object.freeze({
  chatgpt: "Running it sends the prompt to OpenAI and uses your ChatGPT plan.",
  supergrok: "Running it sends the prompt to xAI and uses your SuperGrok plan.",
  claude: "Running it sends the prompt to Anthropic and uses your Claude plan.",
  "local-model": "Running it sends the prompt to the model on your own machine. No provider receives it.",
});

// Which recipe a note is about. Every other note is about the setup as a whole.
const noteRecipe = (code) => code.startsWith("custom_endpoint_") ? "custom-endpoint"
  : code === "n8n_agent_reroute" ? "openai-credential" : null;

// The person's steps in n8n: copy the key, make the credential, add the model node, try it. Notes, the
// other setup and the workflow file go into `more`, the body of the page's one Details, or into a
// Details of their own. Keys stay in the page's one value element. Alternative recipes refer to it;
// neither a second form nor a workflow ever receives a copy of the secret.
export function renderN8nRecipe(root, instructions, { key, model, url, keyButton, modelPicker, more, copyIds = {}, companion, announce } = {}) {
  if (instructions.primary.id === "custom-endpoint" && instructions.primary.evidence !== "tested") throw new TypeError("An untested recipe cannot be the main setup.");
  const doc = root.ownerDocument;
  // Without a new key on the page, n8n already has it.
  const savedKey = !key?.textContent;
  if (keyButton) keyButton.hidden = savedKey;
  const focused = doc.activeElement === modelPicker ? modelPicker : doc.activeElement === keyButton ? keyButton : null;
  const make = (tag, text, className) => {
    const node = doc.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  };
  const icon = (name) => {
    const node = make("span", undefined, `rm-icon rm-icon--${name} rm-icon--sm`);
    node.setAttribute("aria-hidden", "true");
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
  const copyButton = (value, label) => {
    const button = make("button", undefined, "rm-icon-button rm-icon-button--sm");
    button.setAttribute("aria-label", `Copy ${label}`);
    button.append(icon("copy"));
    return copy(button, value, label);
  };
  const isKey = (field) => field.value?.ref === "key";
  const fieldList = (fields, primary) => {
    const list = make("dl", undefined, "rm-dl n8n-recipe__fields");
    for (const field of fields) {
      const row = make("div");
      row.dataset.n8nField = field.id;
      row.append(make("dt", field.label));
      const value = make("dd", undefined, "n8n-recipe__value");
      const ref = field.value?.ref;
      let source;
      if (ref === "key") source = make("span", savedKey ? "Use your saved Relmio key." : primary ? "Paste your Relmio key" : "Relmio key shown above");
      else if (ref === "model") source = primary && model ? model : make("span", model?.textContent || "Choose a model in n8n");
      else {
        source = primary && field.id === "url" && url ? url
          : primary && field.id === "apiKey" && key ? key : make("span", field.value || field.note);
        if (source === url || source === key) source.textContent = field.value;
      }
      value.append(source);
      if (primary && ref === "model" && modelPicker) {
        source.hidden = true;
        value.append(modelPicker);
      }
      const canCopy = ref === "model" ? Boolean(model?.textContent)
        : !ref && (field.copy || field.id === "timeout");
      if (canCopy) {
        const button = copyButton(() => ref === "model" ? model?.textContent : source.textContent, field.label);
        if (primary && copyIds[field.id]) button.id = copyIds[field.id];
        value.append(button);
      }
      if (field.note && field.value && !ref) value.append(make("span", field.note, "rm-small rm-muted"));
      row.append(value);
      list.append(row);
    }
    return list;
  };
  const parentNote = (node) => make("p", `Use it in ${node.parents.join(" or ")}.`, "rm-small rm-muted");
  const { primary } = instructions;

  root.classList.add("n8n-recipe");
  const steps = make("ol", undefined, "rm-howto n8n-recipe__steps");
  const step = (name, title, ...content) => {
    const item = make("li");
    item.dataset.n8nStep = name;
    const body = make("div", undefined, "rm-howto__body");
    body.append(make("h3", title, "rm-howto__title"), ...content);
    item.append(body);
    steps.append(item);
  };
  const keyField = primary.credential.fields.find(isKey);
  if (keyField) {
    const row = make("div", undefined, "n8n-recipe__key");
    row.append(icon("key"), key ?? make("code"));
    if (keyButton) {
      row.append(copy(keyButton, () => key?.textContent, "Relmio key"));
    } else {
      const button = make("button", undefined, "rm-button rm-button--primary");
      button.append(icon("copy"), make("span", "Copy key"));
      row.append(copy(button, () => key?.textContent, "Relmio key"));
    }
    if (savedKey) step("key", "Use your saved Relmio key.");
    else step("key", "Copy your Relmio key", row, make("p", "Shown only once. Keep it in n8n's credentials.", "rm-small rm-muted"));
  }
  // The person only fills in what n8n does not preset. Details lists the rest.
  const preset = primary.credential.fields.filter((field) => field.preset);
  step("credential", `In n8n: Credentials > New > ${primary.credential.n8nName}`,
    fieldList(primary.credential.fields.filter((field) => !field.preset), true),
    ...(preset.length ? [make("p", "Leave the rest as it is.", "rm-small rm-muted")] : []));
  step("model", `Add this node: ${primary.node.n8nName}`, fieldList(primary.node.settings, true), parentNote(primary.node));

  const file = WORKFLOWS[companion];
  if (typeof file !== "string") throw new TypeError("No workflow for this companion.");
  const path = `/examples/n8n/${file}`;
  const workflow = make("button", "Copy test workflow", "rm-button rm-button--sm");
  workflow.dataset.n8nWorkflow = companion;
  copy(workflow, async () => {
    const response = await fetch(path, { credentials: "omit", mode: "same-origin", redirect: "error" });
    if (!response.ok) throw new Error("The bundled workflow is unavailable.");
    return response.text();
  }, "Test workflow", "Open Details to download it.");
  // Whether this n8n was tested matters before the first run, so it is not left to Details.
  const versionNote = instructions.notes.find(({ code }) => code === "n8n_version_untested");
  step("try", "Try it", workflow,
    make("p", `Paste it onto the n8n canvas. ${RUN_COST[companion]}`, "rm-small rm-muted"),
    ...(versionNote ? [make("p", versionNote.text, "rm-small rm-muted")] : []));
  root.replaceChildren(steps);

  const paragraph = (text) => make("p", text, "rm-small");
  const extras = [...(keyField ? [paragraph(keyField.note)] : []), ...(preset.length ? [fieldList(preset, true)] : [])];
  extras.push(...instructions.notes.filter((note) => note !== versionNote && [null, primary.id].includes(noteRecipe(note.code)))
    .map(({ text }) => paragraph(text)));
  if (instructions.alternative) {
    const alternative = make("details", undefined, "rm-disclosure rm-disclosure--compact");
    const untested = instructions.notes.find(({ code }) => code === "custom_endpoint_untested");
    alternative.append(make("summary", untested?.text ?? instructions.alternative.node.n8nName));
    const body = make("div", undefined, "rm-disclosure__body");
    for (const note of instructions.notes.filter((note) => noteRecipe(note.code) === instructions.alternative.id && note !== untested)) {
      body.append(paragraph(note.text));
    }
    body.append(make("h4", `Credentials > New > ${instructions.alternative.credential.n8nName}`, "rm-field__label"),
      fieldList(instructions.alternative.credential.fields, false),
      make("h4", instructions.alternative.node.n8nName, "rm-field__label"),
      fieldList(instructions.alternative.node.settings, false), parentNote(instructions.alternative.node));
    alternative.append(body);
    extras.push(alternative);
  }
  if (keyField) {
    const figure = make("figure", undefined, "rm-figure");
    const art = make("div", undefined, "rm-figure__art");
    art.setAttribute("role", "img");
    art.setAttribute("aria-label", "The Relmio key appears once. Copy it, then paste it into n8n's API Key field.");
    art.dataset.figure = "key-once";
    figure.append(art);
    extras.push(figure);
  }
  const download = make("a", "Download test workflow (JSON, under 2 KB)", "rm-link rm-link--standalone");
  download.href = path;
  download.download = file;
  const guide = make("a", "Configure n8n", "rm-link rm-link--standalone");
  guide.href = "https://relmio.jpfusin.tech/docs/n8n-configuration";
  guide.target = "_blank";
  guide.rel = "noopener noreferrer";
  guide.append(make("span", " (opens in a new tab)", "rm-visually-hidden"));
  extras.push(paragraph(`You can also import the test workflow as a file. Choose your Relmio credential and a model, then run it once. ${RUN_EFFECT[companion]} Copying does not run a request.`),
    download, guide);
  if (more) more.replaceChildren(...extras);
  else {
    const details = make("details", undefined, "rm-disclosure rm-disclosure--compact");
    const body = make("div", undefined, "rm-disclosure__body");
    body.append(...extras);
    details.append(make("summary", "Details"), body);
    root.append(details);
  }
  bindFigureDisclosures(more ?? root);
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
