import DOMPurify from "isomorphic-dompurify";
import { query } from "../lib/db";

// Hardcoded constant, not user content.
const BANNER_HTML = "<strong>Welcome</strong> to the blog";

export default async function Home() {
  const posts = await query("SELECT id, title, body FROM posts ORDER BY id DESC LIMIT 10");
  return (
    <main>
      <p dangerouslySetInnerHTML={{ __html: BANNER_HTML }} />
      <h1>Blog</h1>
      {posts.map((p: { id: number; title: string; body: string }) => (
        <article key={p.id}>
          <h2>{p.title}</h2>
          <div dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(p.body) }} />
        </article>
      ))}
    </main>
  );
}
