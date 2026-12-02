import { getUser, guardOrigin, safeError, stopTask, unseal } from '@/lib/dify-server';
export async function POST(request: Request) {
  try {
    guardOrigin(request);
    const { token } = await request.json() as { token: string };
    const task = await unseal<{ taskId: string; user: string; expires: number }>(token, 'stop');
    const { user } = await getUser(request);
    if (user !== task.user || task.expires < Date.now()) return Response.json({ error: '停止凭证已过期。' }, { status: 403 });
    await stopTask(task.taskId, user);
    return Response.json({ stopped: true });
  } catch (error) { return Response.json({ error: safeError(error) }, { status: 400 }); }
}
