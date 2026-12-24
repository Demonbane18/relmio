// Guide content for the hosting planner (hosting.html). Facts come from
// the page copy and docs/hosting-compatibility.md. Making a plan reads no server and writes nothing remote.

import { HELP_METADATA } from "./context.js";

export const GUIDE = {
  metadata: HELP_METADATA,
  page: "hosting",
  title: "Pick where n8n runs",
  intro: "See what Relmio can set up on your hosting. Nothing here changes a server.",
  chapters: [
    {
      id: "choose",
      label: "Pick your hosting",
      panel: "#hosting-choose",
      badge: "Hosting picked",
      tips: [
        {
          id: "provider",
          target: "#hosting-choose .route-rows",
          action: "choose",
          title: "Where does n8n run?",
          say: "Press the place where your n8n runs. Hostinger KVM VPS and this computer are tested.",
          done: "clicked",
        },
        {
          id: "matrix",
          target: "#hosting-matrix",
          action: "read",
          title: "Read the table",
          say: "Each row is a kind of hosting. The marks under the table say what Relmio can do there.",
          done: "manual",
        },
      ],
    },
    {
      id: "setup",
      label: "Pick a setup",
      panel: "#hosting-setup",
      badge: "Setup picked",
      tips: [
        {
          id: "root",
          target: "#setup-root",
          action: "read",
          title: "Check your server account",
          say: "Most setups sign in as root. If your host does not offer that, use the local model.",
          done: "manual",
        },
        {
          id: "component",
          target: "#setup-rows",
          action: "choose",
          title: "Pick what you want",
          say: "Press one. Relmio opens its setup, or makes files that you upload yourself.",
          done: "clicked",
        },
      ],
    },
    {
      id: "details",
      label: "Add the details",
      panel: "#hosting-details",
      badge: "Details added",
      tips: [
        {
          id: "model",
          target: "#hosting-model",
          action: "choose",
          title: "Pick a model",
          say: "Pick one of these models. Check yourself that your host has room for it.",
          done: "changed",
        },
        {
          id: "inputs",
          target: "#hosting-inputs",
          action: "type",
          title: "Fill in each box",
          say: "Fill in the boxes. Never type passwords, API keys, tokens or private keys here.",
          done: "manual",
        },
        {
          id: "generate",
          target: "#hosting-generate",
          action: "press",
          title: "Make the files",
          say: "Press Make the files. Relmio makes them on this computer and contacts no server.",
          done: "clicked",
        },
      ],
    },
    {
      id: "review",
      label: "Download your files",
      panel: "#hosting-review",
      badge: "Files downloaded",
      tips: [
        {
          id: "steps",
          target: "#hosting-review-details",
          action: "read",
          title: "Read the steps",
          say: "Open Read the steps before you use the files. Never use them on your existing n8n.",
          done: "manual",
        },
        {
          id: "download",
          target: "#hosting-download-bundle",
          action: "press",
          title: "Download the files",
          say: "Press Download files. The ZIP keeps the folders and the hidden setting files.",
          done: "clicked",
        },
      ],
    },
  ],
  finish: {
    title: "Your files are ready",
    say: "You have the files for your hosting. Relmio did not change any server.",
    next: [
      "Follow the steps in the files",
      "Check access, private routing, memory and storage at your host",
      "Use a guided setup when your hosting has one",
    ],
  },
};
