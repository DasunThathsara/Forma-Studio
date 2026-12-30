import * as DialogPrimitive from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import type { ReactNode } from 'react';

export function Modal({
  open,
  onOpenChange,
  title,
  description,
  children,
  wide = false,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  title: string;
  description?: string;
  children: ReactNode;
  wide?: boolean;
}) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="modal-overlay" />
        <DialogPrimitive.Content
          className={`modal-content ${wide ? 'modal-wide' : ''}`}
          aria-describedby={description ? 'modal-description' : undefined}
        >
          <DialogPrimitive.Title className="modal-title">{title}</DialogPrimitive.Title>
          {description && (
            <DialogPrimitive.Description id="modal-description" className="muted">
              {description}
            </DialogPrimitive.Description>
          )}
          <DialogPrimitive.Close className="icon-button modal-close" aria-label="Close dialog">
            <X aria-hidden="true" size={19} />
          </DialogPrimitive.Close>
          {children}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
