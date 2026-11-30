# Examples of code smells

The examples are short and use no real system. The code is only a sketch.

## Feature Envy

Before:

```
class Invoice {
  total(customer) { return customer.items.map(i => i.price * i.count).sum() - customer.discount }
}
```

The method works on the data of the customer. Move it to `Customer.orderTotal()` and call it from `Invoice`.

## Primitive Obsession

Before: `sendMail(to: string, subject: string)` where `to` can be any text.
After: `sendMail(to: EmailAddress, subject: string)` where `EmailAddress` checks the value once.

## Repeated Switches

Before: three functions each have a `switch (kind)` with the same cases.
After: one map from `kind` to a handler that has the three behaviors.

## Message Chains

Before: `order.getCustomer().getAddress().getCountry()`.
After: `order.shippingCountry()`. The caller no longer knows the inner structure.

## Speculative Generality

Before: an interface `PaymentStrategy` with one class, a factory and a registry, but only one payment method.
After: one class. Add the interface when the second method is needed.
