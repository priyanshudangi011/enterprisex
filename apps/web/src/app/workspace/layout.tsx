import { ErpShell } from '@/components/ErpShell';

export default function WorkspaceLayout({ children }: { children: React.ReactNode }) {
  return <ErpShell>{children}</ErpShell>;
}
