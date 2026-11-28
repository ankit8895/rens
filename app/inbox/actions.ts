"use server";

import { auth } from "@clerk/nextjs/server";
import { revalidatePath } from "next/cache";
import { registerRecipient } from "@/src/notifications/recipient";

export async function ensureRecipientRegistered(): Promise<void> {
  const { userId } = await auth();

  if (!userId) {
    return;
  }

  await registerRecipient(userId);
  revalidatePath("/inbox");
}
