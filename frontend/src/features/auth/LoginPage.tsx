import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";

const schema = z.object({ email: z.string().email(), password: z.string().min(8) });
type LoginValues = z.infer<typeof schema>;

export function LoginPage({ onLogin }: { onLogin: () => void }) {
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm<LoginValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      email: "superadmin@hrportal.local",
      password: "SuperAdmin123!"
    }
  });

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-100 px-4">
      <form onSubmit={handleSubmit(onLogin)} className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 shadow-xl">
        <div className="mb-8 text-center">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-brand-600 text-xl font-bold text-white">HR</div>
          <h1 className="text-2xl font-bold text-slate-900">Sign in to HR Portal</h1>
          <p className="mt-2 text-sm text-slate-500">Manage people and payroll securely</p>
        </div>
        <label className="mb-5 block text-sm font-medium text-slate-700">Email
          <input {...register("email")} type="email" className="mt-2 w-full rounded-lg border border-slate-300 px-3 py-2.5 outline-none focus:border-brand-600 focus:ring-2 focus:ring-brand-100" placeholder="name@company.com" />
          {errors.email && <span className="mt-1 block text-xs text-red-600">{errors.email.message}</span>}
        </label>
        <label className="mb-6 block text-sm font-medium text-slate-700">Password
          <input {...register("password")} type="password" className="mt-2 w-full rounded-lg border border-slate-300 px-3 py-2.5 outline-none focus:border-brand-600 focus:ring-2 focus:ring-brand-100" />
          {errors.password && <span className="mt-1 block text-xs text-red-600">{errors.password.message}</span>}
        </label>
        <button disabled={isSubmitting} className="w-full rounded-lg bg-brand-600 px-4 py-3 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50">Sign in</button>
      </form>
    </main>
  );
}
