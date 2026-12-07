import { useEffect, useRef } from 'react';
import DOMPurify from 'dompurify';




export function Bio({ bio }: { bio: string }) {
  return <div dangerouslySetInnerHTML={{ __html: bio }} />;
}




export function Banner({ params }: { params: { msg: string } }) {
  const html = `<b>${params.msg}</b>`;
  return <p dangerouslySetInnerHTML={{ __html: html }} />;
}




export function Widget({ q }: { q: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { ref.current!.innerHTML = q; }, [q]);
  return <div ref={ref} />;
}
