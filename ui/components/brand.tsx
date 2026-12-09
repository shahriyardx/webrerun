import { Play } from "lucide-react";
import Link from "next/link";

export function Brand({ href = "/" }: { href?: string }) {
  return (
    <Link href={href} className="inline-flex w-fit items-center gap-2.5 text-lg font-bold tracking-[-0.035em]">
      <span className="grid size-8 place-items-center rounded-[9px] bg-primary text-primary-foreground">
        <Play className="ml-px size-3.5 fill-current" aria-hidden />
      </span>
      WebRerun
    </Link>
  );
}
