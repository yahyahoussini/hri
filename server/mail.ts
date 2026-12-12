// Sending the shops' reports by e-mail. The server hands a message to an SMTP account the seller owns
// (HRI_SMTP_URL, such as smtps://name:password@smtp.example.com:465). Without one, reports are still
// received and shown in the back office; they are simply not mailed.

export interface Mail { to: string; subject: string; text: string }
export interface Mailer { send(m: Mail): Promise<void> }

/** A mailer over SMTP. The mail library is only loaded when an account is set. */
export async function smtpMailer(url: string, from: string): Promise<Mailer> {
  const name = 'nodemailer'
  const lib: any = await import(/* @vite-ignore */ name)
  const transport = (lib.default ?? lib).createTransport(url)
  return {
    async send(m) {
      await transport.sendMail({ from, to: m.to, subject: m.subject, text: m.text })
    },
  }
}
