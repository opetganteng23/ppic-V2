"use server";
import { revalidatePath } from "next/cache";
import { assertRole } from "@/lib/auth";
import { setThreadStatus } from "@/lib/support";
import { audit } from "@/lib/audit";

export async function setSupportStatusAction(fd: FormData) {
  const me = await assertRole("ADMIN", "FINANCE");
  const id = String(fd.get("threadId") ?? "");
  const status = fd.get("status") === "CLOSED" ? "CLOSED" : "OPEN";
  await setThreadStatus(id, status);
  await audit({ actor: me, action: status === "CLOSED" ? "SUPPORT_CLOSED" : "SUPPORT_REOPENED", targetType: "SupportThread", targetId: id });
  revalidatePath("/admin/chat");
  revalidatePath("/finance/chat");
}
