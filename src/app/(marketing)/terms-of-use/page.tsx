import { LegalPage } from "@/components/LegalPage";

export const metadata = {
  title: "Terms of Use | Directly Listed",
  description:
    "The terms that govern use of the Directly Listed platform and website.",
  alternates: { canonical: "/terms-of-use" },
};

export default function TermsOfUsePage() {
  return <LegalPage slug="terms-of-use" />;
}
