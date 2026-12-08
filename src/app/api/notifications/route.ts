import { NextResponse } from "next/server";
import { NotificationReadSchema } from "@/schemas/detective";
import { getStore } from "@/services/store";

/**
 * Lists proactive notifications sorted newest-first.
 */
export async function GET(): Promise<NextResponse> {
  const store = getStore();
  const notifications = await store.listNotifications();
  const unreadCount = notifications.filter((n) => !n.read).length;
  return NextResponse.json({ notifications, unread_count: unreadCount });
}

/**
 * Marks one or all notifications as read.
 */
export async function PATCH(request: Request): Promise<NextResponse> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const parsed = NotificationReadSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Validation failed." }, { status: 400 });
  }

  const store = getStore();
  await store.markNotificationRead(parsed.data.notification_id, parsed.data.mark_all);
  const notifications = await store.listNotifications();
  return NextResponse.json({
    notifications,
    unread_count: notifications.filter((n) => !n.read).length,
  });
}
