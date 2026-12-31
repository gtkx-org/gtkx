---
__default__: patch
---

The bindings of Camel, GMime, gcr, uhttpmock and libskk now follow the ownership each library gives its values. Camel's `HeaderAddress.setMembers` and `DB.freeSqlizedString` and libskk's `Rule.getMetadata` are no longer generated, and a Camel `MimeFilter` written in JavaScript can no longer give output.
