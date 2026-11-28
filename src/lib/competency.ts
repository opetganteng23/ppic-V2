/** Kompetensi inti pilot (berbasis ICAO/EASA CBTA). */
export const COMPETENCIES = [
  { code: "APK", label: "Application of Procedures" },
  { code: "COM", label: "Communication" },
  { code: "FPA", label: "Flight Path Management – Automation" },
  { code: "FPM", label: "Flight Path Management – Manual" },
  { code: "KNO", label: "Knowledge" },
  { code: "LTW", label: "Leadership & Teamwork" },
  { code: "PSD", label: "Problem Solving & Decision Making" },
  { code: "SAW", label: "Situation Awareness" },
  { code: "WLM", label: "Workload Management" },
] as const;

export const SCORE_LABEL: Record<number, string> = {
  1: "1 – Tidak memenuhi",
  2: "2 – Perlu perbaikan",
  3: "3 – Memenuhi standar",
  4: "4 – Di atas standar",
  5: "5 – Sangat baik",
};
