import Link from 'next/link';

/** Pixel wordmark from the Figma. */
export function Logo({ href = '/scheduled' }: { href?: string }) {
  return (
    <Link href={href} className="inline-flex items-center font-pixel text-[30px] leading-none tracking-wide text-ink" aria-label="MailFlow home">
      ONB
    </Link>
  );
}
