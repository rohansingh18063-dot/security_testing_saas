export function canDeleteUsers(): boolean {
  return localStorage.getItem('role') === 'admin';
}

export async function deleteUser(id: string) {
  if (!canDeleteUsers()) return;
  await fetch(`/api/admin/users/${id}`, { method: 'DELETE' });
}
