interface IndexEntry {
  path: string;
  what: string;
}

interface Dictionary {
  concepts: { id: string; status?: string; broader?: string; deprecated_by?: string }[];
}

export function indexEntries(markdown: string, root: string): IndexEntry[];
export function updateHandback(source: string, entries: IndexEntry[]): string;
export function checkGlossary(glossary: string, terms: Dictionary, classes: Dictionary): number;
export function dictionaryPin(files: Record<string, string>): string;
export function repin(text: string, current: string, next: string): string;
