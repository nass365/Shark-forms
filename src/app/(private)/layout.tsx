import { BrandDark } from "@/components/brand/logo";

export default function PrivateLayout({ children }: LayoutProps<"/">) {
  return (
    <>
      <BrandDark />
      {children}
    </>
  );
}
