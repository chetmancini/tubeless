Each input contains zero or more unquoted id,account,amount records, one per line.
Trim fields, ignore blank lines, accept LF and CRLF. IDs and account names are
nonempty case-sensitive strings. Amounts are signed base-10 dollars with at least
one integer digit, optional + or - and optional decimal point followed by 1–3 digits.
Round each record to cents with ties away from zero. No negative zero. All cents
and sums fit in safe integers. A malformed record throws Error("invalid row").

Corrections replace an earlier record with the same id, even across files and
account moves. Last record in input order wins. Include accounts whose surviving
transactions sum to zero. Omit accounts with no surviving transactions.
The return value is an ordinary object. All names including "__proto__" are valid.
