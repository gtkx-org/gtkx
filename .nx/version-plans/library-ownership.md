---
__default__: patch
---

Camel keeps the data, content types and strings that its parsers, filters and string functions give, and takes ownership of the pooled strings and header addresses it receives; `HeaderAddress.setMembers` and `DB.freeSqlizedString` are no longer generated, and a `MimeFilter` written in JavaScript can no longer give output.
GMime streams take ownership of the file or byte array they are created with, `StreamMem.setByteArray` gives the stream an array that it frees once `setOwner(true)` is called, and a `CertificateList` keeps the certificate it returns.
In gcr, a `GeneralName` keeps the bytes that `getValueRaw` returns.
A uhttpmock `Message` keeps the address, headers and bodies it returns.
In libskk, `Rule.getMetadata` is no longer generated: read the `metadata` property instead.
