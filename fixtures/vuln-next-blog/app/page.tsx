import { query } from "../lib/db";

export default async function Home() {
  const posts = await query("SELECT id, title, body FROM posts ORDER BY id DESC LIMIT 10");
  return (
    <main>
      <h1>Blog</h1>
      {posts.map((p: { id: number; title: string; body: string }) => (
        <article key={p.id}>
          <h2>{p.title}</h2>
          <div dangerouslySetInnerHTML={{ __html: p.body }} />
        </article>
      ))}
    </main>
  );
}
