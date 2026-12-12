// nexxo-fp: 436486b4
import { redirect } from "next/navigation";
import { Landing } from "@/components/landing";
import { pageSession } from "./_lib/session";

export default async function Home() {
  const session = await pageSession();
  if (session.status === "full") redirect("/wallet");
  if (session.status === "recovery") redirect("/recover");
  return <Landing />;
}
