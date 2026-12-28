import { LegalPage } from "@/components/LegalPage";

export const metadata = {
  title: "Privacy Policy | Directly Listed",
  description:
    "How Directly Listed collects, uses, and protects your information across the platform.",
  alternates: { canonical: "/privacy-policy" },
};

export default function PrivacyPolicyPage() {
  return <LegalPage slug="privacy-policy" />;
}
