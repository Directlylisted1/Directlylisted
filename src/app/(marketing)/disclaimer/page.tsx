import { LegalPage } from "@/components/LegalPage";

export const metadata = {
  title: "Disclaimer | Directly Listed",
  description:
    "Platform disclaimer: Directly Listed is a technology platform operated by Adamson Brothers Corp., not a broker-dealer, investment adviser, underwriter, or funding portal.",
  alternates: { canonical: "/disclaimer" },
};

export default function DisclaimerPage() {
  return <LegalPage slug="disclaimer" />;
}
