import {
  Body,
  Button,
  Container,
  Head,
  Heading,
  Hr,
  Html,
  Preview,
  render,
  Section,
  Text,
  toPlainText,
} from 'react-email';

export const FIXTURE_EMAIL = {
  preview: 'Reset your Acme password',
  heading: 'Reset your password',
  body: 'We received a request to reset the password for your Acme account.',
  buttonLabel: 'Reset password',
  buttonHref: 'https://acme.com/reset',
  footer: 'If you did not ask for this, you can ignore this email.',
} as const;

export interface RenderedFixture {
  html: string;
  text: string;
}

const FixtureEmail = () => (
  <Html lang="en">
    <Head />
    <Preview>{FIXTURE_EMAIL.preview}</Preview>
    <Body style={{ backgroundColor: '#ffffff', margin: 0 }}>
      <Container
        style={{
          maxWidth: '600px',
          padding: '24px',
          fontFamily: 'Arial, Helvetica, sans-serif',
        }}
      >
        <Heading as="h1" style={{ fontSize: '24px', color: '#111111' }}>
          {FIXTURE_EMAIL.heading}
        </Heading>
        <Text style={{ fontSize: '16px', color: '#333333' }}>
          {FIXTURE_EMAIL.body}
        </Text>
        <Section>
          <Button
            href={FIXTURE_EMAIL.buttonHref}
            style={{
              backgroundColor: '#111111',
              color: '#ffffff',
              padding: '14px 24px',
              fontSize: '16px',
            }}
          >
            {FIXTURE_EMAIL.buttonLabel}
          </Button>
        </Section>
        <Hr />
        <Text style={{ fontSize: '12px', color: '#666666' }}>
          {FIXTURE_EMAIL.footer}
        </Text>
      </Container>
    </Body>
  </Html>
);

export const renderFixture = async (): Promise<RenderedFixture> => {
  const html = await render(<FixtureEmail />);
  return { html, text: toPlainText(html) };
};
