import Link from 'next/link';

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#080D1B] px-4 py-10">
      <Link href="/" className="mb-6 flex items-center gap-2.5">
        <img src="/icon.svg" alt="" className="h-9 w-9" />
        <span className="text-xl font-semibold text-white">
          Cyber<span className="text-cyan-400">Deck</span>
        </span>
      </Link>
      <div className="panel w-full max-w-md p-6">{children}</div>
      <p className="mt-5 text-center text-xs text-slate-600">
        One universal platform. Multiple independent cyber cafe businesses.
      </p>
    </div>
  );
}
