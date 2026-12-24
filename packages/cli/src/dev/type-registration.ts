const REPEATED_REGISTRATION_PATTERN = /registerClass: .+ is already registered/;

const isRepeatedRegistration = (cause: unknown): boolean =>
    cause instanceof Error && REPEATED_REGISTRATION_PATTERN.test(cause.message);

export { isRepeatedRegistration };
