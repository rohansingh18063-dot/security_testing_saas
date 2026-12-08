type Session = { user: { role: string } };

export function canDeleteUsers(session: Session): boolean {
  return session.user.role === 'admin';
}

export async function deleteUser(session: Session, id: string) {
  if (!canDeleteUsers(session)) return;
  await fetch(`/api/admin/users/${id}`, { method: 'DELETE' });
}
