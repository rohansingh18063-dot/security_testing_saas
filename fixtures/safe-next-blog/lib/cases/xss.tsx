import { useEffect, useRef } from 'react';
import DOMPurify from 'dompurify';




export function BioSafe({ bio }: { bio: string }) {
  return <div>{bio}</div>;
}




export function BannerSafe({ msg }: { msg: string }) {
  return <p dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(msg) }} />;
}




export function WidgetSafe({ q }: { q: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { ref.current!.textContent = q; }, [q]);
  return <div ref={ref} />;
}
