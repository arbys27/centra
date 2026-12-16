import Image from "next/image";

export default function CouncilLogo({ className = "" }: { className?: string }) {
  return (
    <Image
      className={className}
      src="/csc-logo.png"
      alt="14th Central Student Council seal"
      width={300}
      height={300}
      priority
    />
  );
}
