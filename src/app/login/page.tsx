import { redirect } from "next/navigation";
import { LoginCard } from "@/components/auth/LoginCard";
import { getSessionFromCookies } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

export default async function LoginPage() {
  let hasConfigError = false;
  let hasSession = false;

  try {
    const session = await getSessionFromCookies();
    hasSession = session !== null;
  } catch {
    hasConfigError = true;
  }

  if (hasSession) {
    redirect("/");
  }

  return <LoginCard configError={hasConfigError} />;
}
