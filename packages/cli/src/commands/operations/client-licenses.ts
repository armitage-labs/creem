import * as components from "creem/models/components";
import { decode, type OperationHandler } from "../../lib/operation";

export const handlers: Record<string, OperationHandler> = {
  activateClientLicense: (client, parameters, body, options) => {
    const b = decode(
      components.ActivateLicenseRequestEntity$outboundSchema,
      components.ActivateLicenseRequestEntity$inboundSchema,
      body,
    );
    return client.clientLicenses.activate(b, options);
  },
  deactivateClientLicense: (client, parameters, body, options) => {
    const b = decode(
      components.DeactivateLicenseRequestEntity$outboundSchema,
      components.DeactivateLicenseRequestEntity$inboundSchema,
      body,
    );
    return client.clientLicenses.deactivate(b, options);
  },
  validateClientLicense: (client, parameters, body, options) => {
    const b = decode(
      components.ValidateLicenseRequestEntity$outboundSchema,
      components.ValidateLicenseRequestEntity$inboundSchema,
      body,
    );
    return client.clientLicenses.validate(b, options);
  },
};
