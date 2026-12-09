import Link from "next/link";

export default function ServiceUnavailable() {
  return (
    <main className="mx-auto max-w-xl p-8">
      <h1 className="text-3xl font-semibold">Login service unavailable</h1>
      <p className="mt-3">WebRerun could not reach the identity service.</p>
      <Link href="/login" className="mt-5 inline-block underline">Try again</Link>
    </main>
  );
}
