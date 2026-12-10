import { Play } from "lucide-react";
import Link from "next/link";

export function Brand({ href = "/" }: { href?: string }) {
  return (
    <Link href={href} className="brand-link inline-flex w-fit items-center gap-2.5 text-lg font-bold tracking-tight">
      <span className="grid size-9 place-items-center rounded-xl bg-primary bg-linear-to-b from-white/20 to-black/10 text-white shadow-[inset_0_1px_0_rgb(255_255_255/0.3)]">
        <Play className="ml-px size-3.5 fill-current" aria-hidden />
      </span>
      WebRerun
    </Link>
  );
}
