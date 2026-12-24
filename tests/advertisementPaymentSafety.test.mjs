// Requieren PostgreSQL real: no se consideran aprobadas por usar un mock de RPC.
import test from "node:test";

test.todo("una aprobación repetida repara la publicidad incompleta");
test.todo("un evento pendiente tardío no degrada un pago aprobado");
test.todo("un error al actualizar la publicidad revierte también el pago");
test.todo("un reembolso anterior no cancela una publicidad renovada");
test.todo("las reservas concurrentes producen un único ciclo pendiente");
test.todo("una revisión administrativa concurrente no reactiva un pago reembolsado");
// Checkout Pro puede generar otro pago para el mismo flujo tras un rechazo.
test.todo("un intento aprobado después de otro rechazado conserva ambos pagos sin bloquear el ciclo");
