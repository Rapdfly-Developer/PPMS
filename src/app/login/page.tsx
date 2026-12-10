import type { Metadata } from "next";
import LoginClient from "./LoginClient";

export const metadata: Metadata = {
  title: "Sign in · RF Health",
  robots: { index: false, follow: false },
};

export default function LoginPage() {
  return <LoginClient />;
}
