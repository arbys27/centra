export const PROGRAM_OPTIONS = [
  "BEED",
  "BSBA",
  "BSBA-HRM",
  "BSCPE",
  "BSEDEN",
  "BSEDSS",
  "BSIE",
  "BSIT",
  "BSPSYCH",
  "DCPET",
  "DIT"
] as const;

export type Program = (typeof PROGRAM_OPTIONS)[number];

export const YEAR_SECTIONS_BY_PROGRAM: Record<Program, readonly string[]> = {
  BEED: ["1-1", "2-1", "3-1", "4-1"],
  BSBA: ["4-1", "4-2"],
  "BSBA-HRM": ["1-1", "1-2", "2-1", "2-2", "3-1", "3-2", "4-1", "4-2"],
  BSCPE: ["1-1", "1-2", "1-3", "2-1", "2-2", "2-3", "3-1", "4-1"],
  BSEDEN: ["1-1", "1-2", "2-1", "3-1", "4-1"],
  BSEDSS: ["1-1", "3-1", "4-1"],
  BSIE: ["1-1", "2-1", "3-1", "4-1"],
  BSIT: ["1-1", "1-2", "1-3", "2-1", "2-2", "2-3", "3-1", "3-2", "4-1"],
  BSPSYCH: ["1-1", "1-2", "2-1", "2-2", "3-1", "3-2", "4-1"],
  DCPET: ["1-1", "2-1", "3-1", "1-3", "2-3"],
  DIT: ["1-1", "2-1", "3-1", "1-3", "2-3"]
};

const PROGRAM_ALIASES: Record<string, Program> = {
  BEED: "BEED",
  BSBA: "BSBA",
  BSBAHRM: "BSBA-HRM",
  BSCPE: "BSCPE",
  BSEDEN: "BSEDEN",
  BSEDSS: "BSEDSS",
  BSIE: "BSIE",
  BSIT: "BSIT",
  BSPSY: "BSPSYCH",
  BSPSYCH: "BSPSYCH",
  DCPET: "DCPET",
  DIT: "DIT"
};

export function canonicalProgram(value: string): Program | null {
  const key = value.toLocaleUpperCase().replace(/[^A-Z0-9]/g, "");
  return PROGRAM_ALIASES[key] ?? null;
}

export function canonicalYearSection(value: string): string | null {
  const normalized = value.trim()
    .replace(/\s*(?:[-–—]\s*)?\(?\s*(?:LADDERIZ(?:E|ED)|LADDERIS(?:E|ED))\s*\)?\s*$/i, "")
    .replace(/\s/g, "");
  return /^\d+-\d+$/.test(normalized) ? normalized : null;
}

export function isValidProgramSection(program: string, yearSection: string): program is Program {
  const canonical = canonicalProgram(program);
  const section = canonicalYearSection(yearSection);
  return Boolean(canonical && section && YEAR_SECTIONS_BY_PROGRAM[canonical]?.includes(section));
}

export function yearSectionLabel(yearSection: string): string {
  return /-\s*3$/.test(yearSection) ? `${yearSection} — Ladderized` : yearSection;
}
