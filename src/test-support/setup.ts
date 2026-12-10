// Obsidian exposes `activeDocument` (the document of the focused window); tests have only one.
Object.assign(globalThis, { activeDocument: document });
