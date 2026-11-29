"""Editable starter content shared by public websites and the site manager."""


def default_public_site_content(tenant, center_name=None):
    name = (center_name or "").strip() or tenant.name
    return {
        "center_name": name,
        "tagline": "A place to learn. A path forward.",
        "hero_kicker": f"Welcome to {name}"[:140],
        "hero_title": "Your next chapter starts here.",
        "hero_subtitle": (
            f"Explore learning opportunities at {name}. Discover our programs, "
            "find the information you need and speak with our team about your next step."
        ),
        "hero_primary_label": "Explore our courses",
        "hero_primary_url": "courses",
        "hero_secondary_label": "Talk to our team",
        "hero_secondary_url": "contact",
        "about_title": f"About {name}"[:220],
        "about_body": (
            f"Welcome to {name}. Whether you are exploring a new subject or planning "
            "the next stage of your education, this is a place to discover your options "
            "and start a conversation.\n\n"
            "Browse our programs and contact our team to discuss your learning goals. "
            "We can help you check course content, entry levels, class schedules, "
            "fees and enrollment requirements before you decide."
        ),
        "about_highlights": [
            "Explore courses and learning levels",
            "Ask about schedules and entry requirements",
            "Confirm fees before enrolling",
            "Connect with our team",
        ],
        "contact_title": "Let’s plan your next step.",
        "contact_body": (
            "Have a question about a course or enrollment? Tell us what you would like "
            "to study, and ask our team about available programs, class times, fees "
            "and registration requirements."
        ),
        "contact_email": tenant.email,
        "contact_phone": tenant.phone,
        "contact_address": tenant.address,
        "office_hours": "Contact our team to confirm visiting hours.",
        "chat_title": "How can we help?",
        "chat_welcome_message": "Ask us about courses, schedules, fees or enrollment.",
        "seo_title": name[:180],
        "seo_description": (
            f"Explore programs at {name}. Find course information and contact our "
            "team about class schedules, fees and enrollment."
        )[:320],
        "footer_note": f"Explore programs, ask questions and plan your next step with {name}."[:220],
    }
