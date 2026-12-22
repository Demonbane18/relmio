// Shared figures for wizard pages. Mark a slot in the page:
//
//   <figure class="rm-figure">
//     <div class="rm-figure__art" role="img" aria-label="What it shows" data-figure="connect"></div>
//   </figure>
//
// then call renderFigures(). Each slot receives the figure's wide and narrow
// drawings from /figures/, inlined so the kit recolors them for the theme and
// picks one by width. A drawing that fails to load removes its figure; nearby
// text still carries the meaning. See DESIGN.md, Figures.

export const FIGURE_NAMES = Object.freeze([
  "connect",
  "computer-server",
  "docker-network",
  "key-once",
  "fingerprint",
]);

const SVG_NAMESPACE = "http://www.w3.org/2000/svg";

async function loadDrawing(file) {
  const response = await fetch(`/figures/${file}.svg`);
  if (!response.ok) {
    throw new Error(`Figure ${file} returned ${response.status}.`);
  }
  const drawing = new DOMParser()
    .parseFromString(await response.text(), "image/svg+xml")
    .documentElement;
  // A parse error yields a <parsererror> document instead of an SVG root.
  if (drawing.namespaceURI !== SVG_NAMESPACE || drawing.localName !== "svg") {
    throw new Error(`Figure ${file} is not an SVG drawing.`);
  }
  return document.importNode(drawing, true);
}

export async function renderFigures(root = document) {
  const slots = [...root.querySelectorAll("[data-figure]")]
    .filter((slot) => FIGURE_NAMES.includes(slot.dataset.figure));
  await Promise.all(slots.map(async (slot) => {
    const name = slot.dataset.figure;
    try {
      const drawings = await Promise.all([name, `${name}-narrow`].map(loadDrawing));
      slot.replaceChildren(...drawings);
    } catch {
      slot.closest?.(".rm-figure")?.remove();
    }
  }));
}

const boundDisclosures = new WeakSet();

// One attempt per disclosure, including a failed request or a quick reopen.
export function bindFigureDisclosures(root = document) {
  for (const slot of root.querySelectorAll("[data-figure]")) {
    const details = slot.closest("details");
    if (!details || boundDisclosures.has(details)) continue;
    boundDisclosures.add(details);
    let loaded = false;
    const load = () => {
      if (!details.open || loaded) return;
      loaded = true;
      void renderFigures(details);
    };
    details.addEventListener("toggle", load);
    load();
  }
}
