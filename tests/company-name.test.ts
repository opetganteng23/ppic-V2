import { describe, expect, it } from "vitest";
import { companyNameKey, findDuplicateCompany, tidyCompanyName } from "@/lib/company-name";

const existing = [{ id: "1", name: "PT Garuda Maintenance Facility" }, { id: "2", name: "Lion Air" }];

describe("nama perusahaan duplikat (temuan #1, AUT-03)", () => {
  it.each(["pt garuda maintenance facility", "PT  Garuda   Maintenance Facility", " PT Garuda Maintenance Facility ", "P.T. Garuda Maintenance Facility", "PT GARUDA-MAINTENANCE FACILITY", "ptgarudamaintenancefacility"])("%j dianggap sama", (n) => {
    expect(findDuplicateCompany(n, existing)?.id).toBe("1");
  });
  it("nama berbeda lolos", () => {
    expect(findDuplicateCompany("PT Garuda Indonesia", existing)).toBeUndefined();
  });
  it("mengabaikan dirinya sendiri saat edit", () => {
    expect(findDuplicateCompany("lion air", existing, "2")).toBeUndefined();
  });
  it("nama kosong/simbol saja tidak cocok apa pun", () => {
    expect(companyNameKey("  .. ")).toBe("");
    expect(findDuplicateCompany("..", existing)).toBeUndefined();
  });
  it("rapikan spasi untuk disimpan", () => {
    expect(tidyCompanyName("  PT   Maju\tJaya ")).toBe("PT Maju Jaya");
  });
});
