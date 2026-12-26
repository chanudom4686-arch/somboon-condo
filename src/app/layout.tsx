import type { Metadata } from "next";
import { IBM_Plex_Sans_Thai, JetBrains_Mono } from "next/font/google";
import "./globals.css";

const ibmPlexThai = IBM_Plex_Sans_Thai({
  variable: "--font-thai",
  subsets: ["thai", "latin"],
  weight: ["400", "500", "600", "700"],
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  variable: "--font-mono",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  display: "swap",
});

export const metadata: Metadata = {
  title: "สมบูรณ์คอนโดทาวน์ (674) - ระบบบริหารและออกบิล",
  description: "ระบบบริหารจัดการนิติบุคคลคอนโด 195 ห้อง จดมิเตอร์ ออกบิล 4 ต่อ A4 และรับชำระ",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="th"
      suppressHydrationWarning
      className={`${ibmPlexThai.variable} ${jetbrainsMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col bg-[#EDF2F7] text-[#1E293B] selection:bg-[#DBEAFE] selection:text-[#1E3A5F]">
        {children}
      </body>
    </html>
  );
}
