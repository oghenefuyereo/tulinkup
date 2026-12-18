export default function AuthCard({ title, description, wide = false, children }) {
  return (
    <main className="flex min-h-[calc(100dvh-128px)] items-start justify-center bg-[#f7f9fd] px-4 py-6 sm:px-8 sm:py-10">
      <div className={`my-auto w-full min-w-0 ${wide ? "max-w-[600px]" : "max-w-[470px]"} rounded-[26px] border border-[#e2e7ef] bg-white p-5 text-[#17233d] shadow-[0_18px_60px_rgba(28,45,78,.08)] [overflow-wrap:anywhere] sm:p-9`}>
        <h1 className={`font-extrabold tracking-[-.04em] text-[#173472] ${wide ? "text-2xl sm:text-3xl" : "text-3xl"}`}>{title}</h1>
        {description && <p className="mt-2 text-sm leading-6 text-[#566680]">{description}</p>}
        <div className={`space-y-5 text-sm leading-6 ${wide ? "mt-4" : "mt-7"}`}>{children}</div>
      </div>
    </main>
  );
}
