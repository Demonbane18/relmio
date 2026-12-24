import { commitAuthorization, readRegistration } from "../../src/services/siwc-session.mjs";

// The person signs in here again to an account that moved to an installation. This computer owns the record
// again, and the record remembers where the account moved. Returns the binding that the next review gets.
export async function signInAgain(registration, tokens) {
  const { clientId, identity, generation } = await readRegistration(registration);
  const account = await commitAuthorization({ ...registration, clientId, identity, runtimeId: "wizard",
    expectedGeneration: generation, tokens });
  return { registrationId: account.registrationId, clientId, generation: account.generation,
    ownerHostId: account.ownerHostId, ownerRuntimeId: account.ownerRuntimeId };
}
