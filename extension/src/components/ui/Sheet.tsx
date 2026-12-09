import { useEffect, useRef, type ReactNode } from 'react';

/** Modal sheet on a native <dialog>: focus trapping, Esc to close and inert background come for free. */
export function Sheet({
  open,
  onClose,
  title,
  children,
  footer,
  width = 520,
  testId,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  width?: number;
  testId?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      data-testid={testId}
      onClose={onClose}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose(); // backdrop click
      }}
      style={{ width }}
      className="m-auto mt-[12vh] max-h-[76vh] max-w-[calc(100vw-32px)] overflow-hidden rounded-xl border border-line bg-raised p-0 text-fg shadow-[0_24px_64px_rgb(0_0_0/0.28)] open:flex open:flex-col open:animate-sheet-in"
    >
      {open && (
        <>
          <header className="border-b border-line px-5 py-3.5 text-[14px] font-semibold">{title}</header>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
          {footer && <footer className="flex items-center justify-end gap-2 border-t border-line bg-fg/[0.02] px-5 py-3">{footer}</footer>}
        </>
      )}
    </dialog>
  );
}
