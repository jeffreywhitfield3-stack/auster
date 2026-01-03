import "./globals.css"
import TopNav from "@/components/TopNav"

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-zinc-50 text-slate-900 antialiased">
        <TopNav />
        {children}
      </body>
    </html>
  )
}
