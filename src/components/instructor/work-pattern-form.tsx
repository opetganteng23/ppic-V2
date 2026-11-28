import { ActionForm, Input, SubmitButton } from "@/components/forms";
import { saveWorkPatternAction } from "@/app/instructor/actions";
import { WET_SESSIONS } from "@/lib/time";

const DAYS: [number, string][] = [[1, "Sen"], [2, "Sel"], [3, "Rab"], [4, "Kam"], [5, "Jum"], [6, "Sab"], [0, "Min"]];
const box = "flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-sm dark:border-slate-700";

export type PatternValue = { workDays: number[]; sessions: string[]; categories: string[]; maxSessionsPerWeek: number | null } | null;

/** Hari & sesi kerja rutin + kualifikasi. Tanpa pengaturan = semua hari/sesi/pesawat. */
export function WorkPatternForm({ value, instructorId }: { value: PatternValue; instructorId?: string }) {
  const v = value ?? { workDays: [1, 2, 3, 4, 5, 6, 0], sessions: ["MORNING", "AFTERNOON"], categories: [], maxSessionsPerWeek: null };
  return (
    <ActionForm action={saveWorkPatternAction}>
      {instructorId && <input type="hidden" name="instructorId" value={instructorId} />}
      <fieldset>
        <legend className="mb-1.5 text-sm font-medium">Hari kerja</legend>
        <div className="flex flex-wrap gap-1.5">
          {DAYS.map(([d, l]) => (
            <label key={d} className={box}><input type="checkbox" name="workDays" value={d} defaultChecked={v.workDays.includes(d)} />{l}</label>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend className="mb-1.5 text-sm font-medium">Sesi</legend>
        <div className="flex flex-wrap gap-1.5">
          <label className={box}><input type="checkbox" name="sessions" value="MORNING" defaultChecked={v.sessions.includes("MORNING")} />{WET_SESSIONS.MORNING.label}</label>
          <label className={box}><input type="checkbox" name="sessions" value="AFTERNOON" defaultChecked={v.sessions.includes("AFTERNOON")} />{WET_SESSIONS.AFTERNOON.label}</label>
        </div>
      </fieldset>
      <fieldset>
        <legend className="mb-1.5 text-sm font-medium">Kualifikasi pesawat</legend>
        <div className="flex flex-wrap gap-1.5">
          <label className={box}><input type="checkbox" name="categories" value="BOEING" defaultChecked={v.categories.includes("BOEING")} />Boeing</label>
          <label className={box}><input type="checkbox" name="categories" value="AIRBUS" defaultChecked={v.categories.includes("AIRBUS")} />Airbus</label>
        </div>
        <p className="mt-1 text-xs text-slate-500">Kosongkan bila bisa keduanya.</p>
      </fieldset>
      <Input type="number" name="maxSessionsPerWeek" label="Maks. sesi per minggu" min={1} max={30} defaultValue={v.maxSessionsPerWeek ?? ""} hint="Kosongkan bila tanpa batas." />
      <SubmitButton>Simpan pola kerja</SubmitButton>
    </ActionForm>
  );
}
