export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return <main className="grid min-h-dvh place-items-center bg-background px-5 py-12">{children}</main>;
}
